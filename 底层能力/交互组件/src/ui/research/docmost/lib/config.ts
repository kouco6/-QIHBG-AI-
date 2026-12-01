import { sanitizeUrl } from '@docmost/editor-ext';
export function getFileUploadSizeLimit(){return 50*1024*1024;}
export function getFileUrl(src:string){return src ? sanitizeUrl(src.replace('/api/files/','/platform/v2/research/files/')) : src;}
export function getDrawioUrl(){return (window as unknown as {researchDrawioUrl?:string}).researchDrawioUrl || 'https://embed.diagrams.net';}
