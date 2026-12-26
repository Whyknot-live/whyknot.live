/** A screener report's address opens that report, so its code never leaves in any count. */
export function safePath(text: string): string {
    return text.replace(/\/screener\/report\/[^\s"'?#):]+\/?/g, '/screener/report/');
}
