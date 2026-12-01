// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { BubbleMenu as BaseBubbleMenu } from "@tiptap/react/menus";
import { findParentNode, posToDOMRect, useEditorState } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSetAtom } from "jotai";
import { Node as PMNode } from "@tiptap/pm/model";
import { isEditorReady } from "@docmost/editor-ext";
import { EditorMenuProps, ShouldShowProps } from "@research-docmost/features/editor/components/table/types/types.ts";
import { Button, ActionIcon, LoadingOverlay, Modal, Text, Tooltip, useComputedColorScheme } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import clsx from "clsx";
import { IconLayoutAlignCenter, IconLayoutAlignLeft, IconLayoutAlignRight, IconDownload, IconEdit, IconTrash, IconZoomIn } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { getDrawioUrl, getFileUrl } from "@research-docmost/lib/config.ts";
import { uploadFile } from "@research-docmost/features/page/services/page-service.ts";
import { DrawIoEmbed, DrawIoEmbedRef, EventExit, EventExport, EventSave } from "@capability-ui/research/drawio-embed";
import { decodeBase64ToSvgString, svgStringToFile } from "@research-docmost/lib/utils";
import { IAttachment } from "@research-docmost/features/attachments/types/attachment.types";
import { modals } from "@mantine/modals";
import { useAltTextControl } from "@research-docmost/features/editor/components/common/use-alt-text-control.tsx";
import { lightboxRequestAtom } from "@research-docmost/features/editor/atoms/editor-atoms";
import classes from "../common/toolbar-menu.module.css";
export function DrawioMenu({ editor }: EditorMenuProps) {
    const { t } = useTranslation();
    const setLightboxRequest = useSetAtom(lightboxRequestAtom);
    const [opened, { open, close }] = useDisclosure(false);
    const [initialXML, setInitialXML] = useState<string>("");
    const drawioRef = useRef<DrawIoEmbedRef>(null);
    const computedColorScheme = useComputedColorScheme();
    const [frameReady,setFrameReady]=useState(false);
    const [frameDelayed,setFrameDelayed]=useState(false);
    const [frameKey,setFrameKey]=useState(0);
    useEffect(()=>{if(!opened)return;setFrameReady(false);setFrameDelayed(false);const timer=setTimeout(()=>setFrameDelayed(true),15000);return()=>clearTimeout(timer)},[opened,frameKey]);
    const isDirtyRef = useRef(false);
    const isSavingRef = useRef(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const editorState = useEditorState({
        editor,
        selector: (ctx) => {
            if (!ctx.editor) {
                return null;
            }
            const drawioAttr = ctx.editor.getAttributes("drawio");
            return {
                isDrawio: ctx.editor.isActive("drawio"),
                isAlignLeft: ctx.editor.isActive("drawio", { align: "left" }),
                isAlignCenter: ctx.editor.isActive("drawio", { align: "center" }),
                isAlignRight: ctx.editor.isActive("drawio", { align: "right" }),
                src: drawioAttr?.draftSrc || drawioAttr?.src || null,
                attachmentId: drawioAttr?.attachmentId || null,
                alt: drawioAttr?.alt || "",
            };
        },
    });
    const shouldShow = useCallback(({ state }: ShouldShowProps) => {
        if (!state) {
            return false;
        }
        return editor.isActive("drawio") && editor.getAttributes("drawio")?.src;
    }, [editor]);
    const getReferencedVirtualElement = useCallback(() => {
        if (!isEditorReady(editor))
            return;
        const { selection } = editor.state;
        const predicate = (node: PMNode) => node.type.name === "drawio";
        const parent = findParentNode(predicate)(selection);
        if (parent) {
            const dom = editor.view.nodeDOM(parent?.pos) as HTMLElement;
            const domRect = dom.getBoundingClientRect();
            return {
                getBoundingClientRect: () => domRect,
                getClientRects: () => [domRect],
            };
        }
        const domRect = posToDOMRect(editor.view, selection.from, selection.to);
        return {
            getBoundingClientRect: () => domRect,
            getClientRects: () => [domRect],
        };
    }, [editor]);
    const alignLeft = useCallback(() => {
        editor
            .chain()
            .focus(undefined, { scrollIntoView: false })
            .setDrawioAlign("left")
            .run();
    }, [editor]);
    const alignCenter = useCallback(() => {
        editor
            .chain()
            .focus(undefined, { scrollIntoView: false })
            .setDrawioAlign("center")
            .run();
    }, [editor]);
    const alignRight = useCallback(() => {
        editor
            .chain()
            .focus(undefined, { scrollIntoView: false })
            .setDrawioAlign("right")
            .run();
    }, [editor]);
    const handleDownload = useCallback(() => {
        if (!editorState?.src)
            return;
        const url = getFileUrl(editorState.src);
        const a = document.createElement("a");
        a.href = url;
        a.download = "";
        a.click();
    }, [editorState?.src]);
    const handleDelete = useCallback(() => {
        editor.commands.deleteSelection();
    }, [editor]);
    const { button: altTextButton, panel: altTextPanel, isEditing: isEditingAlt, } = useAltTextControl({
        editor,
        nodeName: "drawio",
        currentAlt: editorState?.alt || "",
    });
    const saveData = useCallback(async (svgXml: string) => {
        if (isSavingRef.current)
            return;
        isSavingRef.current = true;
        setIsSaving(true);
        try {
            const svgString = decodeBase64ToSvgString(svgXml);
            const fileName = "diagram.drawio.svg";
            const drawioSVGFile = await svgStringToFile(svgString, fileName);
            // @ts-ignore
            const pageId = editor.storage?.pageId;
            const attachmentId = editorState?.attachmentId;
            let attachment: IAttachment = null;
            if (attachmentId) {
                attachment = await uploadFile(drawioSVGFile, pageId, attachmentId);
            }
            else {
                attachment = await uploadFile(drawioSVGFile, pageId);
            }
            editor.commands.updateAttributes("drawio", {
                src: `/platform/v2/research/files/${attachment.id}/${attachment.fileName}?t=${new Date(attachment.updatedAt).getTime()}`,
                title: attachment.fileName,
                size: attachment.fileSize,
                attachmentId: attachment.id,
                draftSrc: null,
            });
            isDirtyRef.current = false;
        }
        finally {
            isSavingRef.current = false;
            setIsSaving(false);
        }
    }, [editor, editorState?.attachmentId]);
    const handleClose = useCallback(() => {
        if (!isDirtyRef.current) {
            close();
            return;
        }
        modals.openConfirmModal({
            title: t("Unsaved changes"),
            children: (<Text size="sm">
          {t("You have unsaved changes that will be lost.")}
        </Text>),
            centered: true,
            labels: { confirm: t("Discard"), cancel: t("Cancel") },
            confirmProps: { color: "red" },
            onConfirm: () => {
                isDirtyRef.current = false;
                close();
            },
        });
    }, [close, t]);
    const handleOpen = useCallback(async () => {
        if (!editorState?.src)
            return;
        setIsLoading(true);
        try {
            const url = getFileUrl(editorState.src);
            const request = await fetch(url, {
                credentials: "include",
                cache: "no-store",
            });
            const blob = await request.blob();
            const reader = new FileReader();
            reader.readAsDataURL(blob);
            reader.onloadend = () => {
                const base64data = (reader.result || "") as string;
                setInitialXML(base64data);
            };
        }
        catch (err) {
            console.error(err);
        }
        finally {
            setIsLoading(false);
            isDirtyRef.current = false;
            open();
        }
    }, [editorState?.src, open]);
    useEffect(() => {
        if (!opened)
            return;
        const interval = setInterval(() => {
            if (isDirtyRef.current && !isSavingRef.current && drawioRef.current) {
                drawioRef.current.exportDiagram({ format: "xmlsvg" });
            }
        }, 60000);
        return () => clearInterval(interval);
    }, [opened]);
    useEffect(() => {
        if (!opened)
            return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                handleClose();
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [opened, handleClose]);
    return (<>
      <BaseBubbleMenu editor={editor} pluginKey={`drawio-menu`} ref={(element) => {
            if (element)
                element.style.zIndex = "35";
        }} updateDelay={0} getReferencedVirtualElement={getReferencedVirtualElement} options={{
            placement: "top",
            offset: 8,
            flip: false,
        }} shouldShow={shouldShow}>
        {isEditingAlt ? (altTextPanel) : (<div className={classes.toolbar}>
          <Tooltip position="top" label={t("Align left")} withinPortal={false}>
            <ActionIcon onClick={alignLeft} size="lg" aria-label={t("Align left")} variant="subtle" className={clsx({ [classes.active]: editorState?.isAlignLeft })}>
              <IconLayoutAlignLeft size={18}/>
            </ActionIcon>
          </Tooltip>

          <Tooltip position="top" label={t("Align center")} withinPortal={false}>
            <ActionIcon onClick={alignCenter} size="lg" aria-label={t("Align center")} variant="subtle" className={clsx({ [classes.active]: editorState?.isAlignCenter })}>
              <IconLayoutAlignCenter size={18}/>
            </ActionIcon>
          </Tooltip>

          <Tooltip position="top" label={t("Align right")}>
            <ActionIcon onClick={alignRight} size="lg" aria-label={t("Align right")} variant="subtle" className={clsx({ [classes.active]: editorState?.isAlignRight })}>
              <IconLayoutAlignRight size={18}/>
            </ActionIcon>
          </Tooltip>

          <div className={classes.divider}/>

          {altTextButton}

          <div className={classes.divider}/>

          <Tooltip position="top" label={t("Expand")} withinPortal={false}>
            <ActionIcon onClick={() => editorState?.src &&
                setLightboxRequest({
                    src: getFileUrl(editorState.src),
                    type: "image",
                })} size="lg" aria-label={t("Expand")} variant="subtle">
              <IconZoomIn size={18}/>
            </ActionIcon>
          </Tooltip>

          <Tooltip position="top" label={t("Edit")} withinPortal={false}>
            <ActionIcon onClick={handleOpen} size="lg" aria-label={t("Edit")} variant="subtle" loading={isLoading}>
              <IconEdit size={18}/>
            </ActionIcon>
          </Tooltip>

          <Tooltip position="top" label={t("Download")} withinPortal={false}>
            <ActionIcon onClick={handleDownload} size="lg" aria-label={t("Download")} variant="subtle">
              <IconDownload size={18}/>
            </ActionIcon>
          </Tooltip>

          <Tooltip position="top" label={t("Delete")} withinPortal={false}>
            <ActionIcon onClick={handleDelete} size="lg" aria-label={t("Delete")} variant="subtle">
              <IconTrash size={18}/>
            </ActionIcon>
          </Tooltip>
          </div>)}
      </BaseBubbleMenu>

      <Modal.Root opened={opened} onClose={handleClose} fullScreen closeOnEscape={false}>
        <Modal.Overlay />
        <Modal.Content style={{ overflow: "hidden" }}>
          <Modal.Header><Modal.Title>Draw.io</Modal.Title><div style={{display:'flex',gap:12,alignItems:'center'}}>{!frameReady&&<Text size="sm" role="status">{frameDelayed?'未能连接绘图服务，请重试或联系维护者。':'正在连接绘图服务…'}</Text>}{frameDelayed&&!frameReady&&<Button size="compact-sm" onClick={()=>setFrameKey(k=>k+1)}>重新连接</Button>}<Modal.CloseButton aria-label="关闭 Draw.io 绘图"/></div></Modal.Header>
          <Modal.Body pos="relative" p={0} style={{height:"calc(100dvh - 60px)",overflow:"hidden"}}>
            <LoadingOverlay visible={isSaving}/>
            <div style={{ height: "100%" }}>
              <DrawIoEmbed key={frameKey} onLoad={()=>setFrameReady(true)} ref={drawioRef} xml={initialXML} baseUrl={getDrawioUrl()} autosave urlParameters={{
            ui: computedColorScheme === "light" ? "kennedy" : "dark",
            spin: true,
            stealth: true,
            plugins: false,
            lang: "zh",
            libraries: true,
            saveAndExit: true,
            noSaveBtn: true,
        }} onSave={(data: EventSave) => {
            if (data.parentEvent !== "save") {
                return;
            }
            saveData(data.xml).then(() => close()).catch(() => { });
        }} onClose={(data: EventExit) => {
            if (data.parentEvent) {
                return;
            }
            handleClose();
        }} onAutoSave={() => {
            isDirtyRef.current = true;
        }} onExport={(data: EventExport) => {
            saveData(data.data).catch(() => { });
        }}/>
            </div>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
    </>);
}
export default DrawioMenu;
