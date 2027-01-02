import { useMutation, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useId, useState } from "react";
import { API_BASE_URL } from "@/api/client";
import type { operations } from "@/api/schema";
import { infoQuery } from "@/app/info";
import { usePrivileges } from "@/app/privileges";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { download } from "./download";
import { type Card, type Post, typedRelationsQuery } from "./queries";

type ExportBody = NonNullable<
  operations["export_card"]["requestBody"]
>["content"]["application/json"];
type ExportFormat = NonNullable<ExportBody["format"]>;
type ExportSpec = NonNullable<ExportBody["spec"]>;
type ExportImages = NonNullable<ExportBody["images"]>;

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "png", label: "PNG" },
  { value: "charx", label: "CHARX" },
  { value: "json", label: "JSON" },
];

const SPECS_BY_FORMAT: Record<
  ExportFormat,
  readonly { value: ExportSpec; label: string }[]
> = {
  png: [
    { value: "v3+v2", label: "V3 + V2" },
    { value: "v3", label: "V3" },
    { value: "v2", label: "V2" },
  ],
  json: [
    { value: "v3", label: "V3" },
    { value: "v2", label: "V2" },
  ],
  charx: [{ value: "v3", label: "V3" }],
};

function defaultSpec(format: ExportFormat): ExportSpec {
  return SPECS_BY_FORMAT[format][0]?.value ?? "v3";
}

function ExportForm({
  post,
  card,
  onClose,
}: {
  post: Post;
  card: Card;
  onClose(): void;
}) {
  const id = useId();
  const postId = post.id ?? 0;
  const hasAvatar = card.avatar != null;
  const can = usePrivileges();
  const info = useQuery(infoQuery);
  const canShareLinks = can?.("shareLinks:create") ?? false;
  const nsfwLinksDisabled = post.nsfw === true && info.data?.shareLinksNsfw === false;

  const initialFormat: ExportFormat = hasAvatar ? "png" : "charx";
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [spec, setSpec] = useState<ExportSpec>(defaultSpec(initialFormat));
  const [images, setImages] = useState<ExportImages>("embedded");
  const [skipped, setSkipped] = useState<number | null>(null);
  const effectiveImages: ExportImages =
    canShareLinks && !nsfwLinksDisabled ? images : "embedded";

  const exportCard = useMutation({
    mutationFn: () =>
      download(
        `${API_BASE_URL}/modules/cards/post/${postId}/export`,
        `${postId}.${format}`,
        {
          method: "POST",
          body: {
            format,
            spec,
            images: effectiveImages,
          } satisfies ExportBody,
        },
      ),
    onSuccess: (headers) => {
      const count = Number.parseInt(headers.get("X-Lithica-Export-Skipped") ?? "0", 10);
      if (Number.isFinite(count) && count > 0) {
        setSkipped(count);
      } else {
        onClose();
      }
    },
  });

  const handleFormatChange = (next: string) => {
    const nextFormat = next as ExportFormat;
    setFormat(nextFormat);
    setSpec(defaultSpec(nextFormat));
    setSkipped(null);
    exportCard.reset();
  };

  const specs = SPECS_BY_FORMAT[format];

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (exportCard.isPending) {
          return;
        }
        setSkipped(null);
        exportCard.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>Export card</DialogTitle>
        <DialogDescription>Built from the current version.</DialogDescription>
      </DialogHeader>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-sm">Format</legend>
        <RadioGroup
          value={format}
          onValueChange={handleFormatChange}
          className="flex flex-col gap-2"
        >
          {FORMATS.map((one) => {
            const disabled = one.value === "png" && !hasAvatar;
            return (
              <div key={one.value} className="flex items-center gap-2">
                <RadioGroupItem
                  id={`${id}-format-${one.value}`}
                  value={one.value}
                  disabled={disabled || exportCard.isPending}
                />
                <Label
                  htmlFor={`${id}-format-${one.value}`}
                  className={
                    disabled ? "font-normal text-muted-foreground" : "font-normal"
                  }
                >
                  {one.label}
                  {disabled ? " — PNG needs an avatar" : null}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-sm">Spec</legend>
        {specs.length === 1 ? (
          <p className="text-muted-foreground text-sm">
            {specs[0]?.label} (CHARX uses V3 only)
          </p>
        ) : (
          <RadioGroup
            value={spec}
            onValueChange={(value) => {
              setSpec(value as ExportSpec);
              setSkipped(null);
              exportCard.reset();
            }}
            className="flex flex-wrap gap-4"
          >
            {specs.map((one) => (
              <div key={one.value} className="flex items-center gap-2">
                <RadioGroupItem
                  id={`${id}-spec-${one.value}`}
                  value={one.value}
                  disabled={exportCard.isPending}
                />
                <Label htmlFor={`${id}-spec-${one.value}`} className="font-normal">
                  {one.label}
                </Label>
              </div>
            ))}
          </RadioGroup>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-sm">Images</legend>
        <RadioGroup
          value={effectiveImages}
          onValueChange={(value) => {
            setImages(value as ExportImages);
            setSkipped(null);
            exportCard.reset();
          }}
          className="flex flex-col gap-2"
        >
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <RadioGroupItem
                id={`${id}-images-embedded`}
                value="embedded"
                disabled={exportCard.isPending}
              />
              <Label htmlFor={`${id}-images-embedded`} className="font-normal">
                {format === "png" ? "Original links" : "Embedded"}
              </Label>
            </div>
            <p className="pl-6 text-muted-foreground text-xs">
              {format === "png"
                ? "The file holds the main picture only. Other pictures keep their original web address; those without one aren't included."
                : format === "charx"
                  ? "Pictures in the texts are files inside the CHARX. Lumiverse shows them, SillyTavern doesn't."
                  : "Pictures in the texts keep their original web address. Pictures that are only in Lithica aren't included."}
            </p>
          </div>
          {canShareLinks ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id={`${id}-images-links`}
                  value="links"
                  disabled={nsfwLinksDisabled || exportCard.isPending}
                />
                <Label
                  htmlFor={`${id}-images-links`}
                  className={
                    nsfwLinksDisabled
                      ? "font-normal text-muted-foreground"
                      : "font-normal"
                  }
                >
                  Share links
                  {nsfwLinksDisabled
                    ? " — Share links for NSFW posts are off on this site."
                    : null}
                </Label>
              </div>
              <p className="pl-6 text-muted-foreground text-xs">
                Share links have no expiry, are noted &ldquo;Card export&rdquo;, and are
                reused per image. They stop working if NSFW share links are turned off
                or an image is tagged NSFW later.
              </p>
            </div>
          ) : null}
        </RadioGroup>
      </fieldset>

      {exportCard.isError ? <ApiErrorMessage error={exportCard.error} /> : null}

      {skipped !== null ? (
        <Alert>
          <AlertDescription>
            {skipped} images or references were left out (hidden, missing, or only in
            Lithica)
            {format !== "charx" && effectiveImages === "embedded"
              ? ". Export as CHARX to include pictures that are only in Lithica."
              : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={exportCard.isPending}
        >
          Close
        </Button>
        <Button type="submit" disabled={exportCard.isPending}>
          <Download />
          {exportCard.isPending ? "Exporting…" : "Export"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * The card's expressions as a ZIP, for the programs that import them so. The
 * site leaves out videos, so they are not counted here either.
 */
function ExpressionsDownload({ postId }: { postId: number }) {
  const headingId = useId();
  const relations = useQuery(typedRelationsQuery(postId));
  const count = (relations.data?.results ?? []).filter(
    (one) =>
      one.type === "expression-of" && one.post?.mimeType?.startsWith("image/") === true,
  ).length;
  const save = useMutation({
    mutationFn: () =>
      download(
        `${API_BASE_URL}/modules/cards/post/${postId}/expressions`,
        `${postId} expressions.zip`,
      ),
  });

  if (count === 0) {
    return null;
  }
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-2 border-border border-t pt-4"
    >
      <h3 id={headingId} className="font-semibold text-sm">
        Expressions <span className="font-normal text-muted-foreground">{count}</span>
      </h3>
      <p className="text-muted-foreground text-xs">
        For SillyTavern's sprite pack upload and Lumiverse.
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={save.isPending}
        onClick={() => save.mutate()}
      >
        <Download />
        {save.isPending ? "Downloading…" : `Download as ZIP (${count})`}
      </Button>
      {save.isError ? <ApiErrorMessage error={save.error} /> : null}
    </section>
  );
}

export function CardExportDialog({
  post,
  card,
  open,
  onOpenChange,
}: {
  post: Post;
  card: Card;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {open ? (
          <>
            <ExportForm post={post} card={card} onClose={() => onOpenChange(false)} />
            <ExpressionsDownload postId={post.id ?? 0} />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
