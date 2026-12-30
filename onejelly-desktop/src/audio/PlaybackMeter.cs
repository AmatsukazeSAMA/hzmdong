using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// A single default Windows playback endpoint, scoped to the lifetime of the
// parent pipe. Only four RMS values ever leave this process.
internal static class PlaybackMeter
{
    private static readonly ManualResetEvent Quit = new ManualResetEvent(false);
    private static readonly float[] Levels = new float[4];
    private static readonly byte[] Packet = new byte[16];

    private static void Send(Stream output, bool available)
    {
        // Little endian float32: bass, mid, high, total. Negative total signals
        // device loss. Always clear all previous values on disconnection.
        if (!available)
        {
            Array.Clear(Levels, 0, Levels.Length);
            Levels[3] = -1;
        }
        Buffer.BlockCopy(Levels, 0, Packet, 0, Packet.Length);
        output.Write(Packet, 0, Packet.Length);
    }

    private static string DefaultOutput(IMMDeviceEnumerator devices, out IMMDevice device)
    {
        const int Render = 0, Multimedia = 1;
        devices.GetDefaultAudioEndpoint(Render, Multimedia, out device);
        string id;
        device.GetId(out id);
        return id;
    }

    private static bool Changed(IMMDeviceEnumerator devices, string id)
    {
        IMMDevice current = null;
        try { return DefaultOutput(devices, out current) != id; }
        finally { if (current != null) Marshal.ReleaseComObject(current); }
    }

    private static T Activate<T>(IMMDevice device) where T : class
    {
        const uint AllContexts = 23;
        Guid iid = typeof(T).GUID;
        object service;
        return device.Activate(ref iid, AllContexts, IntPtr.Zero, out service) >= 0 ? service as T : null;
    }

    // A hardware mute or zero master volume may be applied after the loopback mix.
    private static bool IsMuted(IAudioEndpointVolume volume)
    {
        bool mute;
        float gain;
        return volume != null && ((volume.GetMute(out mute) >= 0 && mute) ||
            (volume.GetMasterVolumeLevelScalar(out gain) >= 0 && gain <= 0));
    }

    private static void Listen(Stream output)
    {
        const uint Loopback = 0x00020000;
        const int Shared = 0;
        IMMDeviceEnumerator devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice device = null;
        IAudioClient client = null;
        IAudioEndpointVolume volume = null;
        bool started = false;
        IAudioCaptureClient capture = null;
        IntPtr format = IntPtr.Zero;
        try
        {
            string id = DefaultOutput(devices, out device);
            Guid captureId = typeof(IAudioCaptureClient).GUID;
            client = Activate<IAudioClient>(device);
            if (client == null) throw new NotSupportedException();
            volume = Activate<IAudioEndpointVolume>(device); // Optional on some endpoints.
            client.GetMixFormat(out format);
            // Buffer up to 100 ms. Drain the available packets about 30 times a second.
            client.Initialize(Shared, Loopback, 1000000, 0, format, IntPtr.Zero);
            int bufferFrames;
            client.GetBufferSize(out bufferFrames);
            var meter = new BandMeter(format, bufferFrames);
            client.GetService(ref captureId, out capture);
            client.Start();
            started = true;
            var watch = Stopwatch.StartNew();
            while (!Quit.WaitOne(30))
            {
                if (watch.ElapsedMilliseconds >= 1000)
                {
                    if (Changed(devices, id)) break;
                    watch.Restart();
                }
                int frames;
                capture.GetNextPacketSize(out frames);
                while (frames > 0)
                {
                    IntPtr data;
                    uint flags;
                    capture.GetBuffer(out data, out frames, out flags, IntPtr.Zero, IntPtr.Zero);
                    if (frames == 0) break;
                    try { meter.Add(data, frames, flags); }
                    finally { capture.ReleaseBuffer(frames); }
                    capture.GetNextPacketSize(out frames);
                }
                meter.ReadAndReset(Levels);
                if (IsMuted(volume)) Array.Clear(Levels, 0, Levels.Length);
                Send(output, true);
            }
        }
        finally
        {
            if (started)
            {
                try { client.Stop(); }
                catch (ExternalException) { } // Device may already have disconnected.
            }
            if (capture != null) Marshal.ReleaseComObject(capture);
            if (volume != null) Marshal.ReleaseComObject(volume);
            if (client != null) Marshal.ReleaseComObject(client);
            if (device != null) Marshal.ReleaseComObject(device);
            Marshal.FreeCoTaskMem(format);
            Marshal.ReleaseComObject(devices);
        }
    }

    private static int Main(string[] args)
    {
        if (args.Length != 1 || args[0] != "--listen" ||
            !Console.IsInputRedirected || !Console.IsOutputRedirected) return 1;

        // The main process never writes stdin. EOF also stops an orphan if
        // Electron exits unexpectedly and no sound is currently playing.
        ThreadPool.QueueUserWorkItem(delegate
        {
            try { Console.OpenStandardInput().ReadByte(); }
            catch (IOException) { }
            finally { Quit.Set(); }
        });

        try
        {
            using (Stream output = Console.OpenStandardOutput())
            {
                while (!Quit.WaitOne(0))
                {
                    try { Listen(output); }
                    catch (ExternalException) { Send(output, false); Quit.WaitOne(1500); }
                    catch (NotSupportedException) { Send(output, false); Quit.WaitOne(1500); }
                }
            }
            return 0;
        }
        catch (IOException) { return 0; } // Parent disconnected.
        catch (Exception) { return 2; } // No error dialogs from a background process.
    }
}
