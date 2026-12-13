/**
 * Shared shapes for the /tools/inspector checks. Both readers (pasted HTML and
 * pasted llms.txt) report the same three states and nothing else: there is no
 * score out of 100. Eight checks can honestly say pass, warn or fail; a number
 * stacked on top of them would look like a measurement without being one.
 */
export type CheckState = 'pass' | 'warn' | 'fail';

export interface Check {
    /** Stable code a reader can grep for, e.g. `H1_REQUIRED`. */
    code: string;
    label: string;
    state: CheckState;
    detail: string;
    /** 1-based line in the pasted file, when the check can point at one. */
    line?: number;
}

export interface CheckCounts {
    pass: number;
    warn: number;
    fail: number;
}

export function summarise(checks: Check[]): CheckCounts {
    return checks.reduce<CheckCounts>(
        (counts, check) => {
            counts[check.state] += 1;
            return counts;
        },
        { pass: 0, warn: 0, fail: 0 },
    );
}
