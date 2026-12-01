// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20. See docs/docmost/vendor-manifest.json.
import { handleVideoUpload } from "@docmost/editor-ext";
import { uploadFile } from "@research-docmost/features/page/services/page-service.ts";
import { notifications } from "@mantine/notifications";
import { getFileUploadSizeLimit } from "@research-docmost/lib/config.ts";
import { formatBytes } from "@research-docmost/lib";
import i18n from "@research-docmost/i18n.ts";
export const uploadVideoAction = handleVideoUpload({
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
    validateFn: (file) => {
        if (!file.type.includes("video/")) {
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
