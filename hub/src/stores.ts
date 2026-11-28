import {create} from 'zustand';
import type {Role} from './types/domain';
export const useRoleStore=create<{role:Role;setRole:(r:Role)=>void}>((set)=>({role:'OPS_TEAM',setRole:role=>set({role})}));
