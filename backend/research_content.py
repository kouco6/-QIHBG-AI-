"""Research findings exclude blank table scaffolding and separate instructions."""
MEDIA = {'image','video','audio','attachment','drawio','excalidraw','embed','youtube','mathBlock','mathInline'}


def has_content(node):
    # Template tables put both column headings and fixed row labels in headers.
    if node.get('type') == 'tableHeader' or is_instructions(node):
        return False
    return bool(str(node.get('text', '')).strip()) or node.get('type') in MEDIA or any(has_content(c) for c in node.get('content', []))


def is_instructions(node):
    def text(value):
        if value.get('type') == 'text':
            return value.get('text', '')
        return ('\n' if value.get('type') == 'callout' else '').join(text(c) for c in value.get('content', []))
    attrs = node.get('attrs', {})
    return node.get('type') == 'callout' and attrs.get('researchInstructions') is True and (not attrs.get('researchInstructionSource') or attrs['researchInstructionSource'] == text(node))


def final_content(node):
    if is_instructions(node):
        return None
    if 'attrs' in node:
        node = {**node, 'attrs': {k:v for k,v in node['attrs'].items() if k not in ('researchInstructions','researchInstructionSource')}}
    if 'content' not in node:
        return node
    result = {**node, 'content': [clean for child in node['content'] if (clean := final_content(child)) is not None]}
    if result.get('type') in ('doc','tableCell','tableHeader','callout','blockquote','listItem','taskItem','detailsContent','column','tabPanel') and not result['content']:
        result['content'] = [{'type': 'paragraph'}]
    return result


def material_node(node):
    result = {k: v for k, v in node.items() if k not in ('requirements', 'plain')}
    result['content'] = final_content(result['content'])
    return result
