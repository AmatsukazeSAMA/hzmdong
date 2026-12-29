using System;
using System.Runtime.InteropServices;

// Per-channel second-order Butterworth crossovers. Summing channel powers
// instead of averaging samples also measures stereo with opposite phases.
internal sealed class BandMeter
{
    private sealed class Crossover
    {
        private const double Damping = 1.4142135623730951;
        private readonly double g, gain;
        private double state1, state2;

        internal Crossover(int rate, int frequency)
        {
            g = Math.Tan(Math.PI * frequency / rate);
            gain = 1 / (1 + g * (Damping + g));
        }

        internal double Split(double sample, out double high)
        {
            high = (sample - (Damping + g) * state1 - state2) * gain;
            double band = g * high + state1, low = g * band + state2;
            state1 = 2 * band - state1;
            state2 = 2 * low - state2;
            return low;
        }

        internal void Clear() { state1 = state2 = 0; }
    }

    private readonly Crossover[] bass, treble;
    private readonly int channels, bytesPerSample;
    private readonly bool floating;
    private readonly byte[] samples;
    private readonly double[] power = new double[4];
    private int count;

    internal BandMeter(IntPtr format, int bufferFrames)
    {
        // WAVEFORMATEX, optionally followed by the WAVEFORMATEXTENSIBLE fields.
        int tag = (ushort)Marshal.ReadInt16(format, 0);
        channels = Marshal.ReadInt16(format, 2);
        int rate = Marshal.ReadInt32(format, 4);
        int stride = Marshal.ReadInt16(format, 12);
        int bits = Marshal.ReadInt16(format, 14);
        if (tag == 0xfffe && Marshal.ReadInt16(format, 16) >= 22)
        {
            var id = (Guid)Marshal.PtrToStructure(IntPtr.Add(format, 24), typeof(Guid));
            if (id == new Guid("00000001-0000-0010-8000-00aa00389b71")) tag = 1;
            if (id == new Guid("00000003-0000-0010-8000-00aa00389b71")) tag = 3;
        }

        floating = tag == 3 && bits == 32;
        bool pcm = tag == 1 && (bits == 16 || bits == 24 || bits == 32);
        if ((!pcm && !floating) || channels < 1 || rate < 8000 || stride * 8 != channels * bits)
            throw new NotSupportedException();

        bytesPerSample = bits / 8;
        samples = new byte[checked(bufferFrames * stride)];
        bass = new Crossover[channels];
        treble = new Crossover[channels];
        for (int c = 0; c < channels; c++)
        {
            bass[c] = new Crossover(rate, 180);
            treble[c] = new Crossover(rate, 2600);
        }
    }

    private double Read(int i)
    {
        if (floating)
        {
            float x = BitConverter.ToSingle(samples, i);
            return float.IsNaN(x) ? 0 : Math.Max(-1, Math.Min(1, x));
        }
        if (bytesPerSample == 2) return BitConverter.ToInt16(samples, i) / 32768.0;
        if (bytesPerSample == 3)
            return ((samples[i] << 8) | (samples[i + 1] << 16) | (samples[i + 2] << 24)) / 2147483648.0;
        return BitConverter.ToInt32(samples, i) / 2147483648.0;
    }

    internal void Add(IntPtr data, int frames, uint flags)
    {
        const uint Discontinuity = 1, Silent = 2;
        if ((flags & (Discontinuity | Silent)) != 0)
        {
            for (int c = 0; c < channels; c++) { bass[c].Clear(); treble[c].Clear(); }
        }
        int n = checked(frames * channels);
        count += n;
        if ((flags & Silent) != 0 || n == 0) return;
        int size = checked(n * bytesPerSample);
        Marshal.Copy(data, samples, 0, size);
        for (int i = 0; i < size;)
        {
            for (int c = 0; c < channels; c++, i += bytesPerSample)
            {
                double rest, hi;
                double x = Read(i);
                double lo = bass[c].Split(x, out rest);
                double mid = treble[c].Split(rest, out hi);
                power[0] += lo * lo;
                power[1] += mid * mid;
                power[2] += hi * hi;
                power[3] += x * x;
            }
        }
        Array.Clear(samples, 0, size);
    }

    internal void ReadAndReset(float[] levels)
    {
        for (int i = 0; i < power.Length; i++)
        {
            levels[i] = count == 0 ? 0 : (float)Math.Min(1, Math.Sqrt(power[i] / count));
            power[i] = 0;
        }
        count = 0;
    }
}
