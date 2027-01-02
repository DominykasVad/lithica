import { Link } from "@tanstack/react-router";
import { FileUp } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { UploadProgress } from "@/upload/UploadProgress";
import { Failed } from "./Failed";
import { PictureTiles } from "./PictureTiles";
import type { Picture } from "./pictures";
import type { UploadState, usePictureUpload } from "./usePictureUpload";

const BUTTON = "h-10 md:h-8";

/** What became of the last file. */
function Result({
  state,
  chosen,
  onChoose,
  onRetry,
}: {
  state: UploadState;
  chosen: number | null;
  onChoose(picture: Picture): void;
  onRetry(file: File): void;
}) {
  switch (state.step) {
    case "unfit":
      return (
        <p role="alert" className="text-destructive text-sm">
          Not sent: {state.reason}
        </p>
      );
    case "refused":
      return <Failed error={state.error} />;
    case "failed":
      return <Failed error={state.error} onRetry={() => onRetry(state.file)} />;
    case "cancelled":
      return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status">Cancelled.</p>
          <Button
            type="button"
            variant="outline"
            className={BUTTON}
            onClick={() => onRetry(state.file)}
          >
            Try again
          </Button>
        </div>
      );
    case "other":
      return (
        <p role="alert" className="text-sm text-warn">
          {state.existed
            ? "This file is already in Lithica as"
            : "This file was added as"}{" "}
          <Link
            to="/posts/$id"
            params={{ id: String(state.id) }}
            target="_blank"
            className="text-link underline"
          >
            {state.what} #{state.id}
          </Link>
          , not as a picture.
        </p>
      );
    case "done":
      return (
        <div className="flex flex-col gap-2">
          <p role="status" className="text-sm">
            {state.existed
              ? `Already in Lithica as #${state.picture.id}.`
              : `Added as #${state.picture.id}.`}
          </p>
          <PictureTiles
            label="The uploaded picture"
            pictures={[state.picture]}
            chosen={chosen}
            onChoose={onChoose}
          />
        </div>
      );
    default:
      return null;
  }
}

/** A field for one file, which is uploaded at once, and how that goes. */
export function UploadPicture({
  uploading: { state, upload, refuse, cancel },
  chosen,
  onChoose,
}: {
  uploading: ReturnType<typeof usePictureUpload>;
  chosen: number | null;
  onChoose(picture: Picture): void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState(false);
  const busy = state.step === "uploading" || state.step === "creating";

  // the button just used goes as the other comes: the focus stays here
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current !== busy) {
      wasBusy.current = busy;
      (busy ? stop : choose).current?.focus();
    }
  }, [busy]);

  const take = (files: FileList | null) => {
    const [file, ...more] = files ?? [];
    if (busy || !file) {
      return;
    }
    if (more.length > 0) {
      refuse("One picture at a time.");
    } else {
      void upload(file);
    }
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    take(event.dataTransfer.files);
  };

  return (
    <div className="flex flex-col gap-3">
      <section
        aria-label="File"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
        className={cn(
          "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed bg-card px-4 py-6 text-center text-sm",
          dragging ? "border-primary bg-accent" : "border-control-border",
        )}
      >
        {busy ? (
          <div className="flex w-full max-w-md items-center gap-3 text-left">
            <UploadProgress name={state.name} step={state.step} sent={state.sent} />
            {/* not `disabled`: it holds the focus */}
            <Button
              ref={stop}
              type="button"
              variant="outline"
              className={cn(BUTTON, "aria-disabled:opacity-50")}
              aria-disabled={state.step === "creating" || undefined}
              onClick={() => state.step === "uploading" && cancel()}
            >
              {state.step === "creating" ? "Creating…" : "Cancel upload"}
            </Button>
          </div>
        ) : (
          <>
            <FileUp aria-hidden className="size-6 text-muted-foreground" />
            <p>Drop a picture here. It is added to the Library.</p>
            <Button
              ref={choose}
              type="button"
              variant="outline"
              className={BUTTON}
              onClick={() => picker.current?.click()}
            >
              Choose a file
            </Button>
            <input
              ref={picker}
              type="file"
              accept="image/*"
              hidden
              data-testid="picture-file"
              onChange={(event) => {
                take(event.target.files);
                event.target.value = "";
              }}
            />
          </>
        )}
      </section>
      <Result
        state={state}
        chosen={chosen}
        onChoose={onChoose}
        onRetry={(file) => void upload(file)}
      />
    </div>
  );
}
