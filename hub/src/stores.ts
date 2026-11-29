import {create} from 'zustand';
import {createJSONStorage,persist} from 'zustand/middleware';
import type {Role} from './types/domain';
/** Vai trò đang đăng nhập (trang chọn vai trò, không xác thực). Lưu theo tab như mã truy cập: tải lại vẫn giữ, tab mới chọn lại. */
type RoleState={role:Role;signedIn:boolean;signIn:(role:Role)=>void;signOut:()=>void};
export const useRoleStore=create<RoleState>()(persist(set=>({
 role:'OPS_TEAM',signedIn:false,
 signIn:role=>set({role,signedIn:true}),
 signOut:()=>set({signedIn:false}),
}),{name:'mca.role',storage:createJSONStorage(()=>sessionStorage),partialize:({role,signedIn})=>({role,signedIn})}));
