// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { handleAttachmentUpload } from "@docmost/editor-ext";
import { uploadFile } from "@research-docmost/features/page/services/page-service.ts";
import { notifications } from "@mantine/notifications";
import { getFileUploadSizeLimit } from "@research-docmost/lib/config.ts";
import { formatBytes } from "@research-docmost/lib";
import i18n from "@research-docmost/i18n.ts";
export const uploadAttachmentAction = handleAttachmentUpload({
    onUpload: async (file: File, pageId: string): Promise<any> => {
        try {
            return await uploadFile(file, pageId);
        }
        catch (err) {
            notifications.show({
                color: "red",
                message: err?.response.data.message,
            });
            throw err;
        }
    },
    validateFn: (file, allowMedia: boolean) => {
        if ((file.type.includes("image/") ||
            file.type.includes("video/") ||
            file.type === "application/pdf") &&
            !allowMedia) {
            return false;
        }
        if (file.size > getFileUploadSizeLimit()) {
            notifications.show({
                color: "red",
                message: i18n.t("File exceeds the {{limit}} attachment limit", {
                    limit: formatBytes(getFileUploadSizeLimit()),
                }),
            });
            return false;
        }
        return true;
    },
});
