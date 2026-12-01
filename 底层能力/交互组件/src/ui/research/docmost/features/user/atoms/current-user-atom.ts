import {atom} from 'jotai';
// UI preferences only. All identity/authorization is owned by the platform backend.
export const userAtom=atom({settings:{preferences:{editorToolbar:true}}});
export const workspaceAtom=atom({settings:{ai:{generative:false}}});
