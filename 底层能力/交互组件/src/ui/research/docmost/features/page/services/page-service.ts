import {notifications} from '@mantine/notifications';
import type {IAttachment} from '@research-docmost/features/attachments/types/attachment.types';
export async function uploadFile(file:File,pageId:string,attachmentId?:string):Promise<IAttachment>{
 const response=await fetch('/platform/v2/research/nodes/'+encodeURIComponent(pageId)+'/files',{method:'POST',credentials:'same-origin',headers:{'Content-Type':file.type||'application/octet-stream','X-Filename':encodeURIComponent(file.name),...(attachmentId?{'X-Replaces-Attachment':attachmentId}:{})},body:file});
 const result=await response.json();if(!response.ok){const error=new Error(result.message||result.error||'上传失败') as Error & {response:unknown};error.response={data:{message:error.message}};if(/\.(drawio|excalidraw)\.svg$/i.test(file.name))notifications.show({color:'red',message:error.message});throw error;}return result;
}
