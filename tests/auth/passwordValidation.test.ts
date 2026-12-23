import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { getPasswordWarning, minimumPasswordLength, validateNewPassword } from '../../src/domain/auth/passwordValidation';
import policy from '../../supabase/auth/password-policy.json';

describe('existing passwords after a successful login', () => {
  it('only warns for short passwords or a reason reported by Auth', () => {
    const phrase = 'et langt passord';
    expect(getPasswordWarning(phrase, [])).toBeNull();
    expect(getPasswordWarning(phrase, ['characters'])).toBe('weak');
    expect(getPasswordWarning('kort')).toBe('short');
    expect(getPasswordWarning('kort', ['length', 'pwned'])).toBe('leaked');
  });
});

describe('new passwords', () => {
  it('rejects empty and short passwords even when the confirmation matches', () => {
    for (const password of ['', 'a', '12345', 'a'.repeat(14), 'sol og månesky', '🌳'.repeat(14)]) {
      expect(validateNewPassword(password, password)).toContain('minst 15 tegn');
    }
  });

  it('requires an exact match, including case and whitespace', () => {
    const password = 'et langt passord';
    for (const confirmation of ['', password.toUpperCase(), password + ' ', ' ' + password]) {
      expect(validateNewPassword(password, confirmation)).toContain('ikke like');
    }
  });

  it('accepts matching passwords without silently trimming them', () => {
    expect(validateNewPassword('a'.repeat(15), 'a'.repeat(15))).toBeNull();
    expect(validateNewPassword('🌳'.repeat(15), '🌳'.repeat(15))).toBeNull();
    expect(validateNewPassword(' åÆ secure pass ', ' åÆ secure pass ')).toBeNull();
  });

  it('keeps the hosted Auth patch, local configuration and client in sync', () => {
    const config = readFileSync('supabase/config.toml', 'utf8');
    expect(minimumPasswordLength).toBe(15);
    expect(config).toContain(`minimum_password_length = ${minimumPasswordLength}`);
    expect(config).toContain('password_requirements = ""');
    expect(policy).toEqual({
      password_min_length: minimumPasswordLength, password_required_characters: '', password_hibp_enabled: true,
    });
  });
});
