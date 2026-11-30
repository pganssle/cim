// Evaluates the weighting functions from js/cim.js under Node so that the
// Python port can be compared against them. cim.js is a browser script with
// no exports, so it is run unmodified in a node:vm context with just enough
// of the browser stubbed out for its top-level statements to succeed.
//
// Usage: node run_cim.mjs path/to/cim.js < request.json > response.json
//
// The request is {"chords": [name, ...], "cases": [case, ...]}, where a case
// is one of:
//   {"kind": "calculate", "matrix": {...}, "args": [w_w, w_m, threshold]}
//   {"kind": "current", "now": seconds, "target_number": n, "level": name,
//    "sessions": [{start_time, identifications, confusion_matrix}, ...]}
//   {"kind": "draw", "weights": [...], "random": u}
import fs from "node:fs";
import vm from "node:vm";

const request = JSON.parse(fs.readFileSync(0, "utf8"));
const source = fs.readFileSync(process.argv[2], "utf8");

const clock = { now_ms: 0 };
class FakeDate extends Date {
    static now() {
        return clock.now_ms;
    }
}

const random = { value: 0 };
const fake_math = Object.create(Math);
fake_math.random = () => random.value;

const sandbox = {
    CHORDS_TONE: Object.fromEntries(request.chords.map((name) => [name, []])),
    INSTRUMENT_INFO: { piano: {} },
    FIRST_BLACK_INDEX: request.chords.length,
    Date: FakeDate,
    Math: fake_math,
    Storage: function() {},
    console: { log() {} },
    document: { addEventListener() {} },
    localStorage: { getObject: () => null, setObject() {} },
    navigator: {},
    window: {},
    case_input: null,
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: "cim.js" });

// Top-level let/const bindings of cim.js are visible to later scripts run in
// the same context, which is how the state these functions read gets set.
const RUNNERS = {
    calculate: "calculate_coefficients(case_input.matrix, ...(case_input.args || []))",
    current: `
        STATE = {
            current_profile: 100,
            current_chord: case_input.level,
            profiles: {100: {id: 100, target_number: case_input.target_number}},
        };
        _SESSION_HISTORY = {100: {[case_input.level]: case_input.sessions}};
        _CURRENT_COEFFICIENTS = null;
        get_current_coefficients()`,
    draw: "random_elem(case_input.weights.map((_, i) => i), case_input.weights)",
};

const results = request.cases.map((c) => {
    sandbox.case_input = c;
    if (c.now !== undefined) {
        clock.now_ms = c.now * 1000;
    }
    if (c.random !== undefined) {
        random.value = c.random;
    }
    return vm.runInContext(RUNNERS[c.kind], sandbox);
});

process.stdout.write(JSON.stringify(results));
