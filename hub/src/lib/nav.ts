import {LayoutDashboard,Store,Database,Workflow,Bot,Activity,Headphones,MapPin,Settings} from 'lucide-react';
import type {Module} from './permissions';
// Sidebar order = array order within each group (Tiến 28/11: "Dữ liệu merchant" lives under Cấu hình).
export const navGroups=['Tổng quan','Kênh tiếp cận','Cấu hình'];
export const navs:{module:Module;path:string;title:string;Icon:React.ElementType;group:string}[]=[
 {module:'dashboard',path:'/dashboard',title:'Thống kê',Icon:LayoutDashboard,group:'Tổng quan'},
 {module:'merchants',path:'/merchants',title:'Merchant',Icon:Store,group:'Tổng quan'},
 {module:'orchestrator',path:'/orchestrator',title:'Điều phối chăm sóc',Icon:Workflow,group:'Tổng quan'},
 {module:'ai-calls',path:'/ai-calls',title:'AI Call Center',Icon:Bot,group:'Kênh tiếp cận'},
 {module:'telesale',path:'/queues/telesale',title:'Telesale',Icon:Headphones,group:'Kênh tiếp cận'},
 {module:'field',path:'/queues/field',title:'Sale / FO',Icon:MapPin,group:'Kênh tiếp cận'},
 {module:'master-data',path:'/master-data',title:'Dữ liệu merchant',Icon:Database,group:'Cấu hình'},
 {module:'incidents',path:'/incidents',title:'Incidents',Icon:Activity,group:'Cấu hình'},
 {module:'settings',path:'/settings',title:'Cấu hình chung',Icon:Settings,group:'Cấu hình'},
];
