import { describe, expect, it } from 'vitest';
import { maxRecordedFrames, noArReason, noArText, startProblem } from '../problems';
import { warning } from '../guide';

const err = (name: string, message = '') => Object.assign(new Error(message), { name });

describe('what stops a camera scan, in plain words', () => {
  it('says why there is no AR: not https, an iPhone or iPad, no WebXR, or no ARCore', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    expect(noArReason({ secure: false, ua: iphone, hasXr: false })).toBe('insecure');
    expect(noArReason({ secure: true, ua: iphone, hasXr: false })).toBe('apple');
    expect(noArReason({ secure: true, ua: ipadDesktop, hasXr: false, touchMac: true })).toBe('apple');
    expect(noArReason({ secure: true, ua: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0', hasXr: false })).toBe('no-webxr');
    expect(noArReason({ secure: true, ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile', hasXr: true })).toBe('no-arcore');
    expect(noArText('apple')).toMatch(/iPhones and iPads do not let a web page use AR/);
    expect(noArText('apple')).toMatch(/trace from one spot works on an iPhone/);
  });

  it('turns the browser’s errors into what happened and what to do', () => {
    expect(startProblem(err('NotAllowedError', 'Permission denied'), 'ar')).toMatch(/^The camera was not allowed.*press Start again/);
    expect(startProblem(err('NotFoundError'), 'camera')).toBe('No camera was found on this device.');
    expect(startProblem(err('NotReadableError'), 'camera')).toMatch(/used by another app/);
    expect(startProblem(err('NotSupportedError'), 'ar')).toMatch(/ARCore/);
    expect(startProblem(err('Error', 'This browser cannot open a camera.'), 'camera')).toBe('This browser cannot open a camera.');
    expect(startProblem(undefined, 'ar')).toBe('The scan could not be started.');
  });

  it('a phone with little memory keeps a shorter recording', () => {
    expect(maxRecordedFrames(2)).toBe(5_000);
    expect(maxRecordedFrames(4)).toBe(10_000);
    expect(maxRecordedFrames(8)).toBe(20_000);
    expect(maxRecordedFrames(undefined)).toBe(20_000);
  });

  it('lost tracking in the dark says so; in ordinary light, or with no estimate, it says what it always said', () => {
    expect(warning({ tracking: false, light: 0.01 })?.text).toMatch(/too dark/);
    expect(warning({ tracking: false, light: 0.5 })?.text).toMatch(/^Tracking lost\. Hold still/);
    expect(warning({ tracking: false })?.text).toMatch(/^Tracking lost\. Hold still/);
    expect(warning({ tracking: true, light: 0.01 })).toBeNull(); // dark but tracking: nothing to say
  });

  it('while the phone has paused the scan, that is the first thing said', () => {
    expect(warning({ tracking: false, paused: true })?.text).toMatch(/^Paused/);
  });
});
