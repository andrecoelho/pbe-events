// The team's code, kept on the device (#110) so joining again never asks for it.
const JOIN_CODE_KEY = 'pbe.teamJoinCode';

export function rememberJoinCode(code: string) {
  try {
    localStorage.setItem(JOIN_CODE_KEY, code);
  } catch {
    // Storage blocked (private mode): joining again asks for the code.
  }
}

export function rememberedJoinCode() {
  try {
    return localStorage.getItem(JOIN_CODE_KEY);
  } catch {
    return null;
  }
}
