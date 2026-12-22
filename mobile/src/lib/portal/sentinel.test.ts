import { describe, expect, it } from 'vitest';
import {
  isSensitiveFieldLabel,
  maskSensitiveText,
  requiresConfirmationMethod,
  requiresConfirmationScheme,
  validateLocalRpcRequest,
} from './sentinel';

describe('PortalSafetyGuard policy (Sentinel lock)', () => {
  it('blocks irreversible RPC methods until confirmed === true', () => {
    for (const m of ['send_sms', 'whatsapp.send', '/action/install_apk', 'action.delete_data', 'uninstall']) {
      expect(requiresConfirmationMethod(m), m).toBe(true);
      const blocked = validateLocalRpcRequest({ id: 1, method: m });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.code).toBe(-32010);
      expect(validateLocalRpcRequest({ id: 1, method: m, params: { confirmed: true } }).ok).toBe(true);
    }
    expect(validateLocalRpcRequest({ id: 2, method: 'device.status' })).toEqual({
      ok: true,
      method: 'device.status',
      confirmed: false,
    });
  });

  it('requires confirmation for sensitive deep-link schemes and allows standard app links', () => {
    expect(requiresConfirmationScheme('smsto:9876543210')).toBe(true);
    expect(requiresConfirmationScheme('tel:100')).toBe(true);
    expect(requiresConfirmationScheme('package:com.example.app')).toBe(true);
    expect(requiresConfirmationScheme('file:///sdcard/a.apk')).toBe(true);
    expect(requiresConfirmationScheme('content://media/external')).toBe(true);
    expect(requiresConfirmationScheme('https://instagram.com/explore')).toBe(false);
    expect(requiresConfirmationScheme('whatsapp://send?text=hi')).toBe(false);
  });

  it('detects password/OTP/PIN input fields and masks OTP codes in queued notifications', () => {
    expect(isSensitiveFieldLabel('Enter OTP')).toBe(true);
    expect(isSensitiveFieldLabel('Account password')).toBe(true);
    expect(isSensitiveFieldLabel('UPI PIN')).toBe(true);
    expect(isSensitiveFieldLabel('Type a message')).toBe(false);

    expect(maskSensitiveText('Your login OTP is 482910. Do not share.')).toBe(
      'Your login OTP is ••••. Do not share.',
    );
  });
});
