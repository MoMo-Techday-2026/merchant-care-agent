import {LayoutDashboard,Store,Database,Workflow,Bot,Activity,Headphones,MapPin,Settings,Bell} from 'lucide-react';
import {Lightbulb} from 'lucide-react';
import {can,type Module} from './permissions';
import type {Role} from '../types/domain';
// Sidebar order = array order within each group (Tiến 28/11: "Dữ liệu merchant" lives under Cấu hình).
export const navGroups=['Tổng quan','Kênh tiếp cận','Cấu hình'];
export const navs:{module:Module;path:string;title:string;Icon:React.ElementType;group:string}[]=[
 {module:'dashboard',path:'/dashboard',title:'Thống kê',Icon:LayoutDashboard,group:'Tổng quan'},
 {module:'insights',path:'/insights',title:'Insight khách hàng',Icon:Lightbulb,group:'Tổng quan'}, // chất lượng 29/11
 {module:'merchants',path:'/merchants',title:'Merchant',Icon:Store,group:'Tổng quan'},
 {module:'orchestrator',path:'/orchestrator',title:'Điều phối chăm sóc',Icon:Workflow,group:'Tổng quan'},
 {module:'comms',path:'/noti',title:'Thông báo',Icon:Bell,group:'Kênh tiếp cận'}, // escalation order: Thông báo → AI Call Center → CS → Sale/FO
 {module:'ai-calls',path:'/ai-calls',title:'AI Call Center',Icon:Bot,group:'Kênh tiếp cận'},
 {module:'telesale',path:'/queues/telesale',title:'CS',Icon:Headphones,group:'Kênh tiếp cận'},
 {module:'field',path:'/queues/field',title:'Sale / FO',Icon:MapPin,group:'Kênh tiếp cận'},
 {module:'master-data',path:'/master-data',title:'Dữ liệu merchant',Icon:Database,group:'Cấu hình'},
 {module:'incidents',path:'/incidents',title:'Sự cố',Icon:Activity,group:'Cấu hình'},
 {module:'settings',path:'/settings',title:'Cấu hình chung',Icon:Settings,group:'Cấu hình'},
];
/** Trang đăng nhập: các trang của một vai trò theo thứ tự menu, lấy thẳng từ bảng quyền (thao tác được / chỉ xem). */
export const pagesFor=(role:Role)=>({
 edit:navs.filter(n=>can(role,n.module,'edit')).map(n=>n.title),
 view:navs.filter(n=>can(role,n.module)&&!can(role,n.module,'edit')).map(n=>n.title),
});
