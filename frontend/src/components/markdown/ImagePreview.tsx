import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export type PreviewImage = { src: string; alt: string };

export function ImagePreview({
  image,
  onClose,
}: {
  image: PreviewImage | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Dialog open={Boolean(image)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        nestedOverlay
        className="w-fit gap-3 p-3 sm:max-w-[calc(100%-2rem)]"
      >
        <div className="flex min-h-7 items-center gap-3 pr-9">
          <DialogTitle className="min-w-0 flex-1 truncate">
            {image?.alt || t("messages.openImage")}
          </DialogTitle>
          {image && (
            <Button
              variant="outline"
              size="xs"
              nativeButton={false}
              render={
                <a href={image.src} target="_blank" rel="noopener noreferrer" />
              }
            >
              <ExternalLink data-icon="inline-start" />
              {t("messages.openOriginal")}
            </Button>
          )}
        </div>
        {image && (
          <img
            src={image.src}
            alt={image.alt}
            className="mx-auto max-h-[calc(100vh-7rem)] max-w-full rounded-md object-contain"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
