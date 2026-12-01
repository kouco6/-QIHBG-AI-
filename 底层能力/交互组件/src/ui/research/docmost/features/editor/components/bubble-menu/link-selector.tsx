import {useState} from 'react';
import {IconLink} from '@tabler/icons-react';
import {ActionIcon,Popover,TextInput,Button,Group} from '@mantine/core';
import {sanitizeUrl} from '@docmost/editor-ext';
export function LinkSelector({editor}: {editor:any}){
 const [url,setUrl]=useState('');const [opened,setOpened]=useState(false);
 return <Popover opened={opened} onChange={setOpened} withinPortal><Popover.Target><ActionIcon aria-label="链接" onClick={()=>{setUrl(editor.getAttributes('link').href||'');setOpened(!opened)}}><IconLink size={16}/></ActionIcon></Popover.Target><Popover.Dropdown><Group><TextInput aria-label="链接地址" value={url} onChange={e=>setUrl(e.currentTarget.value)}/><Button onClick={()=>{if(url.trim())editor.chain().focus().extendMarkRange('link').setLink({href:sanitizeUrl(url)}).run();else editor.chain().focus().unsetLink().run();setOpened(false)}}>应用链接</Button></Group></Popover.Dropdown></Popover>
}
