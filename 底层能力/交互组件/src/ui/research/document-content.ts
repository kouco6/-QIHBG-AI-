import type {JSONContent} from '@tiptap/core'

/** An empty paragraph is the editor's empty document; non-text blocks remain visible. */
export function researchDocumentIsEmpty(value:JSONContent){
 return !value.content?.length||value.content.every(node=>node.type==='paragraph'&&!node.content?.length)
}
