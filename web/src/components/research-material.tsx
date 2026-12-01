import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { I18nextProvider } from 'react-i18next'
import i18n from '@research-docmost/i18n'
import { NativeResearchEditor } from '@capability-ui/research/native-editor'
import type { JSONContent } from '@tiptap/core'
import '@mantine/core/styles.layer.css'
export function ResearchMaterial({nodes,owner}:{nodes:{id:string;title:string;content:JSONContent}[];owner:string}){
 return <I18nextProvider i18n={i18n}><MantineProvider forceColorScheme={document.documentElement.classList.contains('dark')?'dark':'light'} theme={{fontFamily:'var(--font-sans)'}}><ModalsProvider><div className="grid min-w-0 gap-6">{nodes.map(n=><section key={n.id} className="min-w-0 rounded border p-4"><h3 className="mb-4 text-lg font-semibold">{n.title}</h3><NativeResearchEditor id={'review-'+n.id} owner={owner} value={n.content} editable={false} onChange={()=>{}}/></section>)}</div></ModalsProvider></MantineProvider></I18nextProvider>
}
