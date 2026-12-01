// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { Button, ActionIcon, Card, LoadingOverlay, Modal, Text, useComputedColorScheme } from "@mantine/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { uploadFile } from "@research-docmost/features/page/services/page-service.ts";
import { useDisclosure } from "@mantine/hooks";
import { getDrawioUrl } from "@research-docmost/lib/config.ts";
import { DrawIoEmbed, DrawIoEmbedRef, EventExit, EventExport, EventSave } from "@capability-ui/research/drawio-embed";
import { IAttachment } from "@research-docmost/features/attachments/types/attachment.types";
import { decodeBase64ToSvgString, svgStringToFile } from "@research-docmost/lib/utils";
import clsx from "clsx";
import { IconEdit } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { modals } from "@mantine/modals";
export default function DrawioView(props: NodeViewProps) {
    const { t } = useTranslation();
    const { node, updateAttributes, editor, selected } = props;
    const { attachmentId } = node.attrs;
    const drawioRef = useRef<DrawIoEmbedRef>(null);
    const [initialXML, setInitialXML] = useState<string>("");
    const [opened, { open, close }] = useDisclosure(false);
    const computedColorScheme = useComputedColorScheme();
    const [frameReady,setFrameReady]=useState(false);
    const [frameDelayed,setFrameDelayed]=useState(false);
    const [frameKey,setFrameKey]=useState(0);
    useEffect(()=>{if(!opened)return;setFrameReady(false);setFrameDelayed(false);const timer=setTimeout(()=>setFrameDelayed(true),15000);return()=>clearTimeout(timer)},[opened,frameKey]);
    const isDirtyRef = useRef(false);
    const isSavingRef = useRef(false);
    const [isSaving, setIsSaving] = useState(false);
    useEffect(() => {
        const warn = (event: BeforeUnloadEvent) => { if (isDirtyRef.current) event.preventDefault(); };
        window.addEventListener('beforeunload',warn);
        return () => window.removeEventListener('beforeunload',warn);
    }, []);
    const handleOpen = async () => {
        if (!editor.isEditable) {
            return;
        }
        isDirtyRef.current = false;
        open();
    };
    const saveData = async (svgXml: string, updateSrc = true) => {
        if (isSavingRef.current)
            return;
        isSavingRef.current = true;
        setIsSaving(true);
        try {
            const svgString = decodeBase64ToSvgString(svgXml);
            const fileName = "diagram.drawio.svg";
            const drawioSVGFile = await svgStringToFile(svgString, fileName);
            //@ts-ignore
            const pageId = editor.storage?.pageId;
            let attachment: IAttachment = null;
            if (attachmentId) {
                attachment = await uploadFile(drawioSVGFile, pageId, attachmentId);
            }
            else {
                attachment = await uploadFile(drawioSVGFile, pageId);
            }
            if (updateSrc) {
                updateAttributes({
                    src: `/platform/v2/research/files/${attachment.id}/${attachment.fileName}?t=${new Date(attachment.updatedAt).getTime()}`,
                    draftSrc: null,
                    title: attachment.fileName,
                    size: attachment.fileSize,
                    attachmentId: attachment.id,
                });
            }
            else {
                updateAttributes({
                    draftSrc: `/platform/v2/research/files/${attachment.id}/${attachment.fileName}`,
                    attachmentId: attachment.id,
                });
            }
            isDirtyRef.current = false;
        }
        finally {
            isSavingRef.current = false;
            setIsSaving(false);
        }
    };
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
    useEffect(() => {
        if (!opened)
            return;
        const interval = setInterval(() => {
            if (isDirtyRef.current && !isSavingRef.current && drawioRef.current) {
                drawioRef.current.exportDiagram({ format: "xmlsvg" });
            }
        }, 30000);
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
    return (<NodeViewWrapper data-drag-handle>
      <Modal.Root opened={opened} onClose={handleClose} fullScreen closeOnEscape={false} aria-label={t("Diagram editor")}>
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
            saveData(data.xml, true).then(() => close()).catch(() => { });
        }} onClose={(data: EventExit) => {
            if (data.parentEvent) {
                return;
            }
            handleClose();
        }} onAutoSave={() => {
            isDirtyRef.current = true;
        }} onExport={(data: EventExport) => {
            saveData(data.data, false).catch(() => { });
        }}/>
            </div>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>

      <Card radius="md" onClick={(e) => e.detail === 2 && handleOpen()} p="xs" style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
        }} withBorder className={clsx(selected ? "ProseMirror-selectednode" : "")}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <ActionIcon variant="transparent" color="gray" aria-label={t("Edit diagram")}>
            <IconEdit size={18}/>
          </ActionIcon>

          <Text component="span" size="lg" c="dimmed">
            {t("Double-click to edit Draw.io diagram")}
          </Text>
        </div>
      </Card>
    </NodeViewWrapper>);
}
