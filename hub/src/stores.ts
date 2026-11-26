import {create} from 'zustand';
import type {Role} from './types/domain';
export const useRoleStore=create<{role:Role;setRole:(r:Role)=>void}>((set)=>({role:'OPS_TEAM',setRole:role=>set({role})}));
export const useUiStore=create<{paused:boolean;toggle:()=>void;state:'data'|'loading'|'empty'|'error';setState:(s:'data'|'loading'|'empty'|'error')=>void}>((set)=>({paused:false,toggle:()=>set(s=>({paused:!s.paused})),state:'data',setState:state=>set({state})}));
