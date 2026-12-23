import type {Sheet} from "./scorecard"

export const photoLimit=2*1024*1024
const totalLimit=16*1024*1024
export const photoError="请选择 2 MB 以内的 PNG 或 JPEG 图片。"
export const totalError="整表图片合计最多 16 MB，请移除或缩小图片后重试。"

export function photoBytes(url?:string){
  if(!url)return 0
  const length=url.length-url.indexOf(",")-1
  return length/4*3-(url.endsWith("==")?2:url.endsWith("=")?1:0)
}
export function checkPhoto(url:string){
  const header=/^data:image\/(png|jpeg);base64,/.exec(url)
  if(!header||photoBytes(url)>photoLimit)throw Error(photoError)
  const encoded=url.slice(header[0].length)
  if(encoded.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error("图片编码无效。")
  const data=atob(encoded)
  const valid=header[1]==="png"
    ?data.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR")&&data.endsWith("IEND\xaeB\x60\x82")
    :data.startsWith("\xff\xd8\xff")&&/\xff\xd9\0*$/.test(data)
  if(!valid)throw Error("图片格式与内容不符或含附加数据，请另存为 PNG 或标准 JPEG。")
}
export function imageBudget(doc:Sheet,oldLogo?:string,oldImage?:string){
  let left=totalLimit+photoBytes(oldLogo)+photoBytes(oldImage)
  for(const group of [doc.single,doc.system]){
    for(const vendor of group.vendors)left-=photoBytes(vendor.logo)
    for(const section of group.sections){
      for(const profile of Object.values(section.profiles??{}))left-=photoBytes(profile.image)
    }
  }
  return left
}
