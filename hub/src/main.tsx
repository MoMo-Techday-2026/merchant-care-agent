import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import App from './App';
import IncidentConsole from './pages/IncidentConsole';
import Register from './m4b/Register';
import { Button, Card, Field, Skeleton } from './components/ui';
import { get, HttpError, setCode } from './services/http';
import './style.css';

const client = new QueryClient({defaultOptions: {queries: {
  refetchOnWindowFocus: false,
  retry: (count, error) => !(error instanceof HttpError && error.status === 401) && count < 1,
}}});

function Root() {
  const { pathname } = useLocation();
  const [allowed, setAllowed] = useState<boolean>();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ask = () => setAllowed(false);
    window.addEventListener('mca:access-code', ask);
    void get('/api/v1/users').then(() => setAllowed(true)).catch(e => {
      setAllowed(e.status !== 401);
    });
    return () => window.removeEventListener('mca:access-code', ask);
  }, []);

  async function enter(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setCode(value.trim());
    try {
      await get('/api/v1/users');
      client.clear();
      setAllowed(true);
      setValue('');
    } catch (e) {
      setError(e instanceof HttpError ? e.message : 'Chưa kết nối được máy chủ');
    } finally {
      setBusy(false);
    }
  }

  if (allowed === undefined) return <main className="section-gap"><Skeleton/></main>;
  if (!allowed) return <main className="section-gap" style={{maxWidth: 440, margin: '10vh auto'}}>
    <Card title="Merchant Care Hub"><form className="card-body stack" onSubmit={enter}>
      <p className="muted">Hệ thống chăm sóc merchant MoMo. Nhập mã được cấp để xem.</p>
      <Field label="Mã truy cập"><input type="password" autoFocus required value={value} onChange={e => setValue(e.target.value)}/></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
      <Button type="submit" variant="primary" disabled={busy}>Truy cập</Button>
    </form></Card>
  </main>;
  const path = pathname.replace(/\/$/, '');
  return path === '/incident-console' ? <IncidentConsole/> : path === '/m4b/register' ? <Register/> : <App/>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>
  <QueryClientProvider client={client}><BrowserRouter><Root/><Toaster position="bottom-right" richColors closeButton/></BrowserRouter></QueryClientProvider>
</React.StrictMode>);
