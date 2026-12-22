#pragma once

#include "controller.hpp"
#include <pulsim/blockchain/blocks.hpp>
#include <algorithm>
#include <iostream>
#include <numbers>

namespace model {
inline void require(bool ok) {
    if (!ok) throw std::runtime_error("Invalid Pulsim model.");
}
inline double real() {
    double x;
    require(static_cast<bool>(std::cin >> x) && std::isfinite(x));
    return x;
}
inline int integer(int minimum, int maximum) {
    int x;
    require(static_cast<bool>(std::cin >> x) && x >= minimum && x <= maximum);
    return x;
}
inline double sine(double frequency, double phase, double time) {
    return std::sin(2 * std::numbers::pi * (frequency * time + phase));
}

struct Port {
    int high, low, drive;
    double initial, phase, deadTime;
};

struct Block {
    int kind = 0, input = -1, other = -1, op = 0, ramp = 0, maxCode = 0;
    double low = 0, high = 0, gain = 0, offset = 0, frequency = 0, phase = 0;
    pulsim::blockchain::PIController pi;
    std::vector<double> window;
    double sum = 0;

    static Block read(int analog, int previous, int cycles) {
        Block b;
        b.kind = integer(0, 3);
        const int end = analog + previous - 1;
        switch (b.kind) {
        case 0: { // ADC and optional moving mean
            b.input = integer(0, analog - 1);
            b.low = real(); b.high = real();
            b.maxCode = (1 << integer(2, 24)) - 1;
            const int count = integer(1, 40000);
            b.window.assign(count, real());
            b.sum = b.window.front() * count;
            break;
        }
        case 1: { // discrete PI
            b.input = integer(0, end);
            b.other = integer(-1, end);
            b.gain = real();
            const double kp = real(), ki = real();
            b.low = real(); b.high = real();
            b.pi = {kp, ki, b.low, b.high};
            b.pi.integral = real();
            b.ramp = integer(0, cycles);
            break;
        }
        case 2: // bounded algebra on earlier signals
            b.input = integer(0, end);
            b.op = integer(0, 5);
            b.other = integer(b.op < 2 ? -1 : 0, end);
            b.gain = real(); b.offset = real();
            b.low = real(); b.high = real();
            break;
        case 3: // sampled sinusoidal command
            b.gain = real(); b.frequency = real(); b.offset = real(); b.phase = real();
            break;
        }
        require(b.kind == 3 || b.high > b.low);
        return b;
    }
};

// The power solver depends on Controller only. The block graph and any future
// MCU consume exactly the same sampled inputs, latch times and port order.
struct ControlGraph final : openpe::Controller {
    std::vector<Block> blocks;
    std::vector<Port> ports;

    openpe::Response exchange(const openpe::Sample& s) override {
        openpe::Response response;
        auto& y = response.telemetry;
        y.reserve(blocks.size());
        const auto read = [&](int index) {
            if (index < 0) return 1.0;
            const auto i = static_cast<std::size_t>(index);
            return i < s.analog.size() ? s.analog[i] : y.at(i - s.analog.size());
        };
        std::size_t adc = 0;
        for (auto& b : blocks) {
            double value = 0;
            if (b.kind == 0) {
                require(adc < s.adc.size());
                const auto& a = s.adc[adc++];
                const double sample = a.low + (a.high - a.low) * a.code / a.maxCode;
                auto& delayed = b.window[s.cycle % b.window.size()];
                b.sum += sample - delayed;
                delayed = sample;
                value = b.sum / b.window.size();
            } else if (b.kind == 1) {
                const double ramp = b.ramp ? std::min(1.0, (s.cycle + 1.0) / b.ramp) : 1;
                value = b.pi.update(ramp * b.gain * read(b.other), read(b.input), s.period);
                require(std::isfinite(b.pi.integral));
            } else if (b.kind == 2) {
                double x = read(b.input);
                const double z = read(b.other);
                switch (b.op) {
                case 1: x = std::abs(x); break;
                case 2: x += z; break;
                case 3: x -= z; break;
                case 4: x *= z; break;
                case 5: require(z != 0); x /= z; break;
                }
                const double scaled = b.gain * x + b.offset;
                require(std::isfinite(scaled));
                value = std::clamp(scaled, b.low, b.high);
            } else value = b.offset + b.gain * sine(b.frequency, b.phase, s.time);
            require(std::isfinite(value));
            y.push_back(value);
        }
        for (const auto& p : ports)
            response.pwm.push_back({true, p.drive < 0 ? p.initial : y.at(p.drive)});
        return response;
    }
};
} // namespace model
