#include "control-graph.hpp"
#include <pulsim/events/modulator.hpp>
#include <pulsim/pwl/cache.hpp>
#include <pulsim/pwl/consistent_row.hpp>
#include <pulsim/pwl/device_pool.hpp>
#include <pulsim/solver/run_transient.hpp>

#include <iomanip>
#include <limits>
#include <string>
#include <utility>

namespace model {
using namespace pulsim;
using topology::BranchKind;

struct Source {
    int kind, a, b, shape, row = -1;
    double value, frequency = 0, offset = 0, phase = 0, change = -1, final = 0;

    double at(double time) const {
        if (shape == 0) return value;
        if (shape == 3) return time >= change ? final : value;
        const double wave = sine(frequency, phase, time);
        return offset + value * (shape == 2 ? std::abs(wave) : wave);
    }
};
struct Observation {
    int kind, a, b = -1;
    double resistance = 0;
};
struct Adc {
    int block, signal, maxCode;
    double low, high;
};

struct Network {
    topology::Graph graph;
    pwl::DevicePool devices;
    double period, dt;
    int cycles, steps, sampleStep, nBlocks;
    std::vector<Source> sources;
    std::vector<std::pair<int, double>> loads, initial;
    std::vector<Observation> analog;
    std::vector<std::vector<int>> gates;
    std::vector<Adc> adc;
    std::vector<Port> ports;
    std::vector<int> probes;

    explicit Network(ControlGraph& control) {
        const double frequency = real();
        require(frequency >= 1 && frequency <= 2e6);
        period = 1 / frequency;
        cycles = integer(1, 40000);
        steps = integer(4, 512);
        require(cycles * steps <= 200000);
        dt = period / steps;
        sampleStep = integer(1, steps - 1);
        const double resistance = real(), drop = real();
        require(resistance >= 1e-6 && resistance <= 100 && drop >= 0 && drop <= 20);
        const int nodes = integer(1, 32), branches = integer(1, 64), nGates = integer(0, 8);
        const int nSources = integer(0, 8), nPairs = integer(0, 8);
        const int nLoads = integer(0, 8), nInitial = integer(0, 32);
        nBlocks = integer(0, 16);
        const int nPorts = integer(0, 8), nProbes = integer(1, 16);
        require(nProbes * (cycles * steps + 1) + nBlocks * cycles <= 1000000);
        const auto node = [&] { return integer(-1, nodes - 1); };
        for (int i = 0; i < nodes; ++i) {
            graph.add_node(std::to_string(i));
            analog.push_back({0, i});
        }
        gates.resize(nGates);
        int bits = 0;
        for (int i = 0; i < branches; ++i) {
            const int kind = integer(0, 4), a = node(), b = node();
            const double value = real();
            const int gate = integer(-1, nGates - 1);
            require(a != b && (kind >= 3 || value > 0) && (kind == 4) == (gate >= 0));
            const auto id = graph.add_branch(a, b, kind < 3 ? BranchKind::PassiveLinear : BranchKind::Switch);
            switch (kind) {
            case 0:
                devices.add_resistor(id, {.G = 1.0 / value});
                analog.push_back({1, a, b, value});
                break;
            case 1:
                devices.add_inductor(id, {.L = value});
                analog.push_back({2, id});
                break;
            case 2:
                devices.add_capacitor(id, {.C = value});
                break;
            case 3:
                devices.add_diode(id, 1 / resistance, 1e-9, drop, drop);
                ++bits;
                break;
            case 4:
                devices.add_switch(id, 1 / resistance, 1e-9);
                gates.at(gate).push_back(bits++);
                break;
            }
        }
        for (const auto& group : gates) require(!group.empty());
        for (int i = 0; i < nSources; ++i) {
            Source s{};
            s.kind = integer(0, 1); s.a = node(); s.b = node();
            require(s.a != s.b);
            s.shape = integer(0, 3); s.value = real();
            if (s.shape == 1 || s.shape == 2) {
                s.frequency = real(); s.offset = real(); s.phase = real();
            }
            if (s.shape == 3) {
                s.change = (integer(1, cycles - 1) * steps) * dt;
                s.final = real();
            }
            const auto id = graph.add_branch(s.a, s.b, BranchKind::Source);
            // Pulsim initializes algebraic nodes from the static stamp. Keep
            // the actual start level there, including offsets and phase.
            const double dc = s.at(0);
            if (s.kind == 0) {
                devices.add_voltage_source(id, {.V = dc});
                s.row = devices.branch_var_id_for_source(id, graph);
            } else devices.add_current_source(id, {.I = dc});
            sources.push_back(s);
            analog.push_back({3, i});
        }
        // Differential probes are observers only. They introduce no load.
        for (int i = 0; i < nPairs; ++i) {
            const int a = node(), b = node();
            require(a != b);
            analog.push_back({4, a, b});
        }
        // Inductor row offsets depend on the final voltage source count.
        for (auto& m : analog) if (m.kind == 2)
            m.a = devices.branch_var_id_for_inductor(m.a, graph);
        for (int i = 0; i < nLoads; ++i) {
            const int a = node(), b = node();
            const double r = real();
            require(a != b && r > 0);
            const auto id = graph.add_branch(a, b, BranchKind::Switch);
            devices.add_switch(id, 1.0 / r, 1e-12);
            loads.emplace_back(bits++, integer(1, cycles - 1) * period);
        }
        require(bits <= 12 && devices.state_size(graph) <= 48);
        const int inputs = static_cast<int>(analog.size());
        for (int i = 0; i < nInitial; ++i) {
            const auto& m = analog.at(integer(0, inputs - 1));
            require(m.kind == 0 || m.kind == 2);
            initial.emplace_back(m.a, real());
        }
        for (int i = 0; i < nBlocks; ++i) {
            auto b = Block::read(inputs, i, cycles);
            if (b.kind == 0) adc.push_back({i, b.input, b.maxCode, b.low, b.high});
            control.blocks.push_back(std::move(b));
        }
        std::vector<int> assigned(nGates, 0);
        for (int i = 0; i < nPorts; ++i) {
            Port p{integer(0, nGates - 1), integer(-1, nGates - 1), integer(-1, nBlocks - 1),
                   real(), real() * period, real()};
            require(p.initial >= 0 && p.initial <= 1 && p.phase >= 0 && p.phase < period);
            require(p.deadTime >= 0 && p.deadTime < period / 2 && (p.low >= 0 || p.deadTime == 0));
            ++assigned[p.high];
            if (p.low >= 0) ++assigned[p.low];
            ports.push_back(p);
        }
        for (auto count : assigned) require(count == 1);
        control.ports = ports;
        for (int i = 0; i < nProbes; ++i)
            probes.push_back(integer(0, inputs + nPorts + nGates - 1));
        require((std::cin >> std::ws).eof());
    }

    static double voltage(const Eigen::Ref<const Vector>& x, int n) { return n < 0 ? 0 : x[n]; }

    double measure(const Observation& m, const Eigen::Ref<const Vector>& x, double time) const {
        if (m.kind == 4) return voltage(x, m.a) - voltage(x, m.b);
        if (m.kind == 1) return (voltage(x, m.a) - voltage(x, m.b)) / m.resistance;
        if (m.kind == 3) {
            const auto& s = sources.at(m.a);
            if (s.kind == 0) return -x[s.row];
            // Pulsim records the left limit at a declared source jump.
            return s.shape == 3 && time == s.change ? s.value : s.at(time);
        }
        return x[m.a];
    }
};

using Matrix = std::vector<std::vector<double>>;
void emit(const Matrix& data) {
    std::cout << '[';
    bool first = true;
    for (const auto& row : data) {
        if (!first) std::cout << ',';
        first = false;
        std::cout << '[';
        for (std::size_t k = 0; k < row.size(); ++k) {
            require(std::isfinite(row[k]));
            if (k) std::cout << ',';
            std::cout << row[k];
        }
        std::cout << ']';
    }
    std::cout << ']';
}

void simulate(Network& net, openpe::Controller& controller) {
    auto& graph = net.graph;
    auto& devices = net.devices;
    const auto period = net.period, dt = net.dt;
    const int count = net.cycles * net.steps;
    const auto n = net.ports.size();
    std::vector<events::DutyRegister> duty(n), enabled(n);
    std::vector<events::CarrierPwm> carriers;
    for (std::size_t k = 0; k < n; ++k) {
        const auto& p = net.ports[k];
        duty[k] = {p.initial, events::LatchPolicy::AtCarrierStart, period, p.phase};
        enabled[k] = {1, events::LatchPolicy::AtCarrierStart, period, p.phase};
        const int hi = net.gates[p.high].front();
        const int lo = p.low < 0 ? -1 : net.gates[p.low].front();
        carriers.push_back({period, p.phase, &duty[k], hi, lo, p.deadTime});
        carriers.back().check("PWM");
    }
    const auto schedule = [&](double t) {
        topology::SwitchStateMask mask(graph.num_switches());
        for (std::size_t i = 0; i < n; ++i)
            if (enabled[i].read(t) != 0) carriers[i].apply(t, mask);
        for (const auto& group : net.gates)
            for (std::size_t j = 1; j < group.size(); ++j)
                mask.set(group[j], mask.get(group.front()));
        for (auto [bit, at] : net.loads) mask.set(bit, t >= at - dt * 1e-9);
        return mask;
    };
    const auto edge = [&](double t) {
        double next = std::numeric_limits<double>::infinity();
        for (const auto& pwm : carriers) next = std::min(next, pwm.next_edge(t));
        for (auto [bit, at] : net.loads) if (at > t) next = std::min(next, at);
        return next;
    };
    const auto sourceJump = [&](double t) {
        double next = std::numeric_limits<double>::infinity();
        for (const auto& source : net.sources) if (source.change > t) next = std::min(next, source.change);
        return next;
    };
    Vector initial = Vector::Zero(devices.state_size(graph));
    for (auto [row, value] : net.initial) initial[row] = value;
    solver::BExtraFn extra;
    if (std::any_of(net.sources.begin(), net.sources.end(), [](const auto& s) { return s.shape != 0; })) {
        extra = [&](double time) {
            Vector rhs = Vector::Zero(initial.size());
            for (const auto& s : net.sources) if (s.shape != 0) {
                // Pulsim accumulates the residual. Supply current is positive
                // when delivered into terminal A and returned via terminal B.
                const double amount = s.at(time) - s.at(0);
                if (s.kind == 0) rhs[s.row] = -amount;
                else {
                    if (s.a >= 0) rhs[s.a] -= amount;
                    if (s.b >= 0) rhs[s.b] += amount;
                }
            }
            return rhs;
        };
    }

    Matrix values(net.probes.size(), std::vector<double>(count + 1));
    Matrix outputs(net.nBlocks, std::vector<double>(net.cycles));
    std::vector<int> clipped(net.nBlocks, 0);
    int observed = 0, sampled = 0;
    const auto captureDigital = [&](int index) {
        const double time = index * dt;
        for (std::size_t i = 0; i < net.probes.size(); ++i) {
            const int signal = net.probes[i] - static_cast<int>(net.analog.size());
            if (signal < 0) continue;
            const auto s = static_cast<std::size_t>(signal);
            values[i][index] = s < n ? duty[s].read(time)
                : static_cast<double>(schedule(time).get(net.gates.at(s - n).front()));
        }
    };
    const auto observe = [&](double t, const Vector& state) {
        // Pulsim 3.1 primes at 0 and passes (t[k], x[k-1]) before each
        // physical step. Trigger against the state time, never its end label.
        const int index = static_cast<int>(std::llround(t / dt)) - 1;
        if (index < 0) return;
        require(index == observed++ && index < count);
        captureDigital(index);
        if (index % net.steps != net.sampleStep) return;
        const double at = index * dt;
        const int cycle = index / net.steps;
        require(cycle == sampled++ && state.allFinite());
        std::vector<double> analog;
        for (const auto& m : net.analog) {
            analog.push_back(net.measure(m, state, at));
            require(std::isfinite(analog.back()));
        }
        std::vector<openpe::AdcSample> adc;
        for (const auto& a : net.adc) {
            const double fraction = (analog.at(a.signal) - a.low) / (a.high - a.low);
            const double code = std::round(fraction * a.maxCode);
            if (fraction < 0 || fraction > 1) ++clipped[a.block];
            adc.push_back({a.block, a.signal, static_cast<int>(std::clamp(code, 0.0, double(a.maxCode))),
                           a.maxCode, a.low, a.high});
        }
        std::vector<openpe::PwmPort> ports;
        for (std::size_t k = 0; k < n; ++k) {
            const auto& p = net.ports[k];
            const auto position = pwm_phase::cycle_position(at, p.phase, period);
            const double deadline = p.phase + (position.k + 1) * period;
            ports.push_back({p.high, p.low, deadline, p.phase, p.deadTime, duty[k].read(at),
                             enabled[k].read(at) != 0});
        }
        const auto response = openpe::exchange(controller, {cycle, at, period, analog, adc, ports}, net.nBlocks);
        for (std::size_t i = 0; i < n; ++i) {
            duty[i].write(response.pwm[i].duty, at);
            enabled[i].write(response.pwm[i].enabled ? 1 : 0, at);
        }
        for (int i = 0; i < net.nBlocks; ++i) outputs[i][cycle] = response.telemetry[i];
    };
    pwl::PwlStateSpaceCache cache(graph, devices);
    cache.build_lazy(dt);
    solver::SimulationOptions options{.t_start = 0, .t_end = count * dt, .dt = dt};
    options.max_event_iterations = 32;
    options.strict_event_iterations = true;
    options.discontinuity_restart = true;
    options.enable_substep_state_correction = true;
    const auto startMask = schedule(0);
    const auto result = solver::run_transient(cache, graph, devices, options, schedule,
        extra, false, {}, observe, net.initial.empty() ? nullptr : &initial, {}, nullptr, sourceJump, edge);
    if (result.num_steps() != count + 1 || result.states.size() != result.num_steps() ||
        observed != count || sampled != net.cycles || !result.states_withheld.empty() ||
        !result.event_iteration_breaches.empty() || result.split_event_overflows ||
        result.n_gate_events_unresolved || result.start_row_newton_failed || result.stage2_retry_failures)
        throw std::runtime_error("Incomplete transient.");
    Vector first;
    if (extra) {
        // Pulsim skips the algebraic start row for an opaque RHS callback.
        // At t=0 our callback is exactly zero by construction. Use the same
        // static start solver as for DC without advancing charge or flux.
        bool failed = false;
        first = pwl::consistent_start_row(graph, devices, startMask, 0,
                                          initial, false, nullptr, nullptr, &failed);
        require(!failed);
    }
    captureDigital(count);
    for (int i = 0; i <= count; ++i) {
        const auto state = result.states[i];
        const auto x = i == 0 && extra ? Eigen::Ref<const Vector>(first) : Eigen::Ref<const Vector>(state);
        const double t = i * dt;
        require(std::isfinite(result.times[i]) && x.allFinite() && std::abs(result.times[i] - t) < dt * 1e-6);
        for (std::size_t j = 0; j < net.probes.size(); ++j) {
            const auto k = static_cast<std::size_t>(net.probes[j]);
            if (k < net.analog.size()) values[j][i] = net.measure(net.analog[k], x, t);
        }
    }
    std::cout << std::setprecision(17) << R"({"values":)";
    emit(values);
    std::cout << R"(,"outputs":)";
    emit(outputs);
    std::cout << R"(,"clipped":[)";
    for (int i = 0; i < net.nBlocks; ++i) {
        if (i) std::cout << ',';
        std::cout << clipped[i];
    }
    std::cout << "]}\n";
}
} // namespace model

int main() {
    try {
        std::string protocol;
        model::require((std::cin >> protocol) && protocol == "openpe-pulsim-1");
        model::ControlGraph controller;
        model::Network network(controller);
        model::simulate(network, controller);
        return 0;
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
