import {useEffect, useId, useRef, useState} from 'react';
import {LogOut, UserRound} from 'lucide-react';
import type {WorkspaceIdentity} from './workspace-top-actions';

type Props = {
  user: WorkspaceIdentity;
  role: string;
  current: boolean;
  onLogout: () => void;
};

export default function WorkspaceAccountMenu({user, role, current, onLogout}: Props) {
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null);
  const [failedAvatarVersion, setFailedAvatarVersion] = useState<number>();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (root.current?.contains(document.activeElement)) trigger.current?.focus();
      setOpen(null);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return <div ref={root} className="workspace-account-wrap"
    onPointerEnter={event => {
      if (event.pointerType === 'mouse') setOpen(previous => previous || 'hover');
    }}
    onPointerLeave={() => {
      if (!root.current?.querySelector('.workspace-account-panel :focus')) {
        setOpen(previous => previous === 'hover' ? null : previous);
      }
    }}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
    }}>
    <button ref={trigger} type="button" className="identity workspace-account"
      aria-label={`我的账号：${role} ${user.name}`} aria-controls={panelId} aria-expanded={!!open}
      onClick={() => setOpen(previous => previous === 'pinned' ? null : 'pinned')}>
      <span className="workspace-avatar" aria-hidden="true">
        {user.avatarVersion && user.avatarVersion !== failedAvatarVersion
          ? <img src={`/api/account/avatar?v=${user.avatarVersion}`} alt=""
              onError={() => setFailedAvatarVersion(user.avatarVersion)}/>
          : <UserRound size={18}/>}
      </span>
      <span className="workspace-account-text"><span>{role}</span><small>{user.name}</small></span>
    </button>
    <div id={panelId} hidden={!open} className="workspace-account-panel">
      <a href="/account" aria-current={current ? 'page' : undefined}><UserRound size={17} aria-hidden="true"/>个人信息</a>
      <button type="button" onClick={onLogout}><LogOut size={17} aria-hidden="true"/>退出登录</button>
    </div>
  </div>;
}
