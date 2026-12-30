// Shared title matcher for max-modules.
// Usage: if (!__titleMatch(candidate, expectedTitle, expectedYear, expectedType)) return null;
function __normTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|a|an)\b/g, '').replace(/\s+/g, ' ').trim();
}
function __titleMatch(candidate, expected, expectedYear, expectedType) {
  if (!candidate || !expected) return false;
  const cn = __normTitle(candidate.title || candidate.name || '');
  const en = __normTitle(expected);
  if (!cn) return false;
  if (cn !== en) {
    const ct = cn.split(' '); const et = en.split(' ');
    const inter = ct.filter(t => et.includes(t)).length;
    const sim = inter / Math.max(ct.length, et.length, 1);
    if (sim < 0.9) return false;
  }
  // keep format tags: animated vs live-action must agree
  const candAnim = /animat|anime|cartoon/i.test(String(candidate.title || '') + ' ' + String(candidate.description || ''));
  const expAnim = /animat|anime|cartoon/i.test(String(expected));
  if (candAnim !== expAnim) return false;
  if (expectedType && candidate.type && String(candidate.type).toLowerCase() !== String(expectedType).toLowerCase()) return false;
  if (expectedYear && candidate.year) {
    const dy = Math.abs(Number(candidate.year) - Number(expectedYear));
    if (dy > 1) return false;
  }
  return true;
}
module.exports = { __normTitle, __titleMatch };
