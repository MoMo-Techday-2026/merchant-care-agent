import React from 'react';
import ReactDOM from 'react-dom/client';
import {BrowserRouter,useLocation} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {Toaster} from 'sonner';
import App from './App';
import IncidentConsole from './pages/IncidentConsole';
function Root(){const location=useLocation();return location.pathname.replace(/\/$/,'')==='/incident-console'?<IncidentConsole/>:<App/>;}
import './style.css';
const client=new QueryClient({defaultOptions:{queries:{refetchOnWindowFocus:false,retry:1}}});
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><QueryClientProvider client={client}><BrowserRouter><Root/><Toaster position="bottom-right" richColors closeButton/></BrowserRouter></QueryClientProvider></React.StrictMode>);
