import { describe, expect, it } from 'vitest';
import { redactOtpCodes, scanSmsSpam, summarizeMissedCalls, summarizeSmsInbox } from './spamCheck';

describe('spamCheck', () => {
  it('flags phishing KYC & APK links and tags OTP safely', () => {
    expect(scanSmsSpam({ address: '+919999999999', body: 'Urgent KYC update pending https://bit.ly/x' }).risk).toBe('high');
    expect(scanSmsSpam({ address: '+919999999999', body: 'Install app reward.apk now' }).risk).toBe('high');
    expect(scanSmsSpam({ address: 'VK-BANKIN', body: 'Your OTP is 482913 for login' }).risk).toBe('otp');
    expect(scanSmsSpam({ address: 'Mummy', body: 'Ghar kab aa raha hai?' }).risk).toBe('safe');
  });

  it('redacts OTP codes in summaries', () => {
    expect(redactOtpCodes('Your OTP is 482913 valid 5 mins')).toBe('Your OTP is •••• valid 5 mins');
    expect(redactOtpCodes('Meet at 1030 am')).toBe('Meet at 1030 am');
  });

  it('summarizes missed calls and SMS inbox', () => {
    const now = Date.now();
    expect(
      summarizeMissedCalls([
        { name: 'Rahul', number: '123', type: 'missed', date: now - 1000, durationSec: 0 },
        { name: 'Rahul', number: '123', type: 'missed', date: now - 2000, durationSec: 0 },
        { name: 'Amit', number: '456', type: 'incoming', date: now - 3000, durationSec: 60 },
      ]),
    ).toContain('Rahul (2x)');
    expect(
      summarizeSmsInbox([
        { id: '1', address: 'VK-HDFC', body: 'Your OTP is 123456', date: now, type: 'inbox', read: false },
      ]),
    ).not.toContain('123456');
  });
});
