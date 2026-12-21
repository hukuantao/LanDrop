import { useState, type FormEvent } from 'react';
import { Logo } from './Logo';

export function PinGate({ name, onSubmit }: { name?: string; onSubmit: (pin: string) => Promise<void> }) {
  const [pin, setPinValue] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,8}$/.test(pin)) {
      setErr('请输入 4-8 位数字密码');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await onSubmit(pin);
    } catch (ex: any) {
      setErr(ex?.message || '验证失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="boot-screen">
      <Logo size={56} />
      <h1 className="pin-title">{name || 'LanDrop'} 需要访问密码</h1>
      <p className="pin-sub">请输入电脑端屏幕上显示的访问密码</p>
      <form className="pin-form" onSubmit={submit}>
        <input
          className="input pin-input"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          value={pin}
          onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ''))}
          placeholder="••••"
          autoFocus
        />
        {err && <div className="pin-err">{err}</div>}
        <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
          {busy ? '验证中…' : '进入'}
        </button>
      </form>
    </div>
  );
}
