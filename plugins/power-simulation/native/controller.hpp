#pragma once

#include <cmath>
#include <span>
#include <stdexcept>
#include <vector>

namespace openpe {

// Board-specific peripheral mapping belongs in a trusted future adapter.
// Times are simulation seconds. Inputs remain valid for one exchange only.
struct AdcSample {
    int block, signal, code, maxCode;
    double low, high;
};

struct PwmPort {
    int highGate, lowGate; // -1 when there is no complementary output
    double latchTime, phase, deadTime, appliedDuty;
    bool enabled;
};

struct Sample {
    int cycle;
    double time, period;
    std::span<const double> analog;
    std::span<const AdcSample> adc;
    std::span<const PwmPort> ports;
};

struct Pwm {
    bool enabled;
    double duty;
};

struct Response {
    std::vector<Pwm> pwm;
    std::vector<double> telemetry;
};

struct Controller {
    virtual ~Controller() = default;
    // Advance a device through the sample trigger and return one compare per
    // port for its specified latch deadline, in the same order as ports.
    virtual Response exchange(const Sample& sample) = 0;
};

inline Response exchange(Controller& controller, const Sample& sample, std::size_t channels) {
    auto response = controller.exchange(sample);
    if (response.pwm.size() != sample.ports.size() || response.telemetry.size() != channels)
        throw std::runtime_error("Invalid control channel count.");
    for (const auto& pwm : response.pwm)
        if (!std::isfinite(pwm.duty) || pwm.duty < 0 || pwm.duty > 1)
            throw std::runtime_error("Invalid PWM compare.");
    for (double value : response.telemetry)
        if (!std::isfinite(value)) throw std::runtime_error("Invalid control signal.");
    return response;
}

} // namespace openpe
