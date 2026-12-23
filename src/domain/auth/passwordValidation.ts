export const minimumPasswordLength = 15;

export type PasswordWarning = 'short' | 'leaked' | 'weak';

export function isShortPassword(password: string) {
  // Count Unicode code points, preserving spaces and the exact input for Auth.
  return Array.from(password).length < minimumPasswordLength;
}

// Only evaluate a warning after Auth has accepted the current password.
export function getPasswordWarning(password: string, reasons?: readonly string[]): PasswordWarning | null {
  if (reasons?.includes('pwned')) return 'leaked';
  if (isShortPassword(password) || reasons?.includes('length')) return 'short';
  return reasons?.length ? 'weak' : null;
}

export function validateNewPassword(password: string, confirmation: string): string | null {
  if (isShortPassword(password)) {
    return `Passordet må være minst ${minimumPasswordLength} tegn.`;
  }

  if (password !== confirmation) {
    return 'Passordene er ikke like. Skriv det samme passordet i begge feltene.';
  }

  return null;
}
