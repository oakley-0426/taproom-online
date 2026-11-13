import {Button} from '@/components/ui/button';
import LoginPanel from './login-panel';

export type SessionGateState = 'checking' | 'error' | 'anonymous' | 'signing-out' | 'logout-error';

export function sessionReadError(cause: unknown) {
  if (cause instanceof TypeError) return '无法连接服务器，请检查网络后重试。';
  if (cause instanceof Error && !(cause instanceof SyntaxError) && cause.message) return cause.message;
  return '暂时无法读取账号与权限，请重试。';
}

export default function SessionGate({state, error, onRetry, onLogin}: {
  state: SessionGateState;
  error: string;
  onRetry: () => void;
  onLogin: () => void;
}) {
  if (state === 'anonymous') return <LoginPanel onSuccess={onLogin}/>;
  if (state === 'error' || state === 'logout-error') {
    return <main className="gate">
      <p className="error-box" role="alert">{error}</p>
      <Button type="button" variant="outline" onClick={onRetry}>{state === 'logout-error' ? '重新退出登录' : '重新核对账号'}</Button>
    </main>;
  }
  return <main className="gate" role="status">{state === 'signing-out' ? '正在退出登录…' : '正在核对账号与权限…'}</main>;
}
