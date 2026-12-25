/**
 * 发起 run 弹层（M20 T20.3）：薄壳——mask/ESC/取消交互 + buildLaunchForm 共用表单（launchForm.ts）。
 */
import { el } from './util.ts';
import { buildLaunchForm } from './launchForm.ts';

export function openLaunch(prefillSlug?: string, prefillGraphId?: string): void {
  document.querySelector('.launchMask')?.remove();

  const close = (): void => {
    if (form.busy()) return;
    mask.remove();
    window.removeEventListener('keydown', onKey);
    form.dispose();
  };
  const form = buildLaunchForm({ prefillSlug, prefillGraphId, heading: '发起 run', onCancel: close, onNavigate: close });
  const mask = el('div', { class: 'launchMask' }, [form.node]);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) close();
  });
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  document.body.append(mask);
  form.focus();
}
