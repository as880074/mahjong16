import { describe, expect, it } from 'vitest';
import { installMode, isIos } from './pwa';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const dev = (ua: string, p = {}) => ({ ua, touchPoints: 5, standalone: false, canPrompt: false, ...p });

describe('安裝方式判斷', () => {
  it('iPhone 與 iPad 用手動加入主畫面;Mac 不算', () => {
    expect(installMode(dev(IPHONE))).toBe('ios');
    expect(installMode(dev(MAC))).toBe('ios'); // iPadOS 自稱 Mac,但有觸控
    expect(isIos(dev(MAC, { touchPoints: 0 }))).toBe(false);
    expect(installMode(dev(MAC, { touchPoints: 0 }))).toBe('none');
  });
  it('Android 等瀏覽器給了安裝事件才顯示按鈕', () => {
    expect(installMode(dev(ANDROID))).toBe('none');
    expect(installMode(dev(ANDROID, { canPrompt: true }))).toBe('prompt');
  });
  it('LINE / FB 內建瀏覽器要先換瀏覽器', () => {
    expect(installMode(dev(IPHONE + ' Safari Line/14.19.0'))).toBe('in-app');
    expect(installMode(dev(ANDROID + ' [FB_IAB/FB4A;FBAV/490.0]'))).toBe('in-app');
  });
  it('已經從主畫面開啟就不再提示', () => {
    expect(installMode(dev(IPHONE, { standalone: true }))).toBe('none');
    expect(installMode(dev(ANDROID, { standalone: true, canPrompt: true }))).toBe('none');
  });
});
