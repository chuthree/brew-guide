// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { selectBrowserImage } from './selectBrowserImage';

const picker = () =>
  document.querySelector<HTMLInputElement>('input[type=file]');

afterEach(() => {
  vi.useRealTimers();
});

it('keeps the picker attached when focus returns before the photo', async () => {
  vi.useFakeTimers();
  const result = selectBrowserImage('camera');
  const input = picker()!;
  expect(input.hidden).toBe(true);
  expect(input.capture).toBe('environment');
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('pointerdown'));
  vi.advanceTimersByTime(250);
  const file = new File(['photo'], 'back.jpg', { type: 'image/jpeg' });
  Object.defineProperty(input, 'files', { value: [file] });
  input.dispatchEvent(new Event('change'));
  vi.runAllTimers();
  await expect(result).resolves.toBe(file);
  expect(picker()).toBeNull();
});

it('cleans up after cancellation with or without a browser cancel event', async () => {
  vi.useFakeTimers();
  for (const event of ['pointerdown', 'cancel']) {
    const result = selectBrowserImage('gallery');
    const target = event === 'cancel' ? picker()! : document;
    target.dispatchEvent(new Event(event));
    vi.runAllTimers();
    await expect(result).rejects.toThrow('取消');
    expect(picker()).toBeNull();
  }
});
