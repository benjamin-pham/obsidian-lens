"use client";

import { useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface ImageLightboxProps {
  src: string | null;
  alt: string;
  onClose: () => void;
}

/**
 * Modal lightbox for zooming into note images (50% - 300%).
 */
export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  const [scale, setScale] = useState(1);

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setScale(1);
      onClose();
    }
  };

  return (
    <Dialog open={src !== null} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-[calc(100%-2rem)] flex-col sm:max-w-4xl">
        <DialogHeader className="flex-row items-center justify-between gap-2 pr-8">
          <div className="min-w-0">
            <DialogTitle className="truncate text-sm">
              {alt || "Image preview"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Zoom: {Math.round(scale * 100)}%
            </DialogDescription>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
              aria-label="Zoom out"
            >
              <ZoomOut className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => setScale(1)}
              aria-label="Reset zoom"
            >
              <RotateCcw className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => setScale((s) => Math.min(3, Number((s + 0.25).toFixed(2))))}
              aria-label="Zoom in"
            >
              <ZoomIn className="size-3.5" />
            </Button>
          </div>
        </DialogHeader>

        {src && (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md border border-border bg-muted/20 p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              style={{
                transform: `scale(${scale})`,
                transformOrigin: "center center",
              }}
              className="max-h-[70vh] max-w-full rounded object-contain transition-transform duration-150"
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
