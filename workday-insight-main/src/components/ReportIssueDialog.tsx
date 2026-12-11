import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ImagePlus, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ReportIssueDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-fill the description (used by the Punch assistant's report flow). */
  initialMessage?: string;
}

// Must stay within the issue-screenshots bucket's file_size_limit
// (migration 20260706000000_issue_report_images.sql).
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * Lets any signed-in user (employee / HR / admin) describe a problem; the report
 * is stored in the `issue_reports` table (RLS scopes it to the caller's company).
 * An optional error screenshot is uploaded to the public `issue-screenshots`
 * bucket and linked via `image_url` so the superadmin sees it with the ticket.
 */
export function ReportIssueDialog({ open, onOpenChange, initialMessage }: ReportIssueDialogProps) {
  const { user, companyId } = useAuth();
  const [message, setMessage] = useState("");

  // Adopt the pre-fill each time the dialog opens with one — the caller
  // (Punch) hands over the freshest description at click time.
  useEffect(() => {
    if (open && initialMessage) setMessage(initialMessage);
  }, [open, initialMessage]);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const setImage = (file: File | null) => {
    if (preview) URL.revokeObjectURL(preview);
    if (!file) {
      setImageFile(null);
      setPreview(null);
      return;
    }
    if (!file.type.startsWith("image/")) {
      toast({ title: "Only images can be attached", description: "Please pick a PNG, JPG or WebP file.", variant: "destructive" });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast({ title: "Image too large", description: "Please attach an image under 5 MB.", variant: "destructive" });
      return;
    }
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
  };

  const submit = async () => {
    const trimmed = message.trim();
    if (!trimmed) return;
    if (!user?.id || !companyId) {
      toast({ title: "Couldn't send report", description: "Please try again after signing in.", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      // Upload the screenshot first so the report row links it atomically.
      let imageUrl: string | null = null;
      if (imageFile) {
        const ext = (imageFile.name.split(".").pop() || "png").toLowerCase();
        // Keyed under the company prefix so storage RLS scopes the write.
        const path = `${companyId}/${user.id}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("issue-screenshots")
          .upload(path, imageFile, { contentType: imageFile.type });
        if (upErr) throw upErr;
        imageUrl = supabase.storage.from("issue-screenshots").getPublicUrl(path).data.publicUrl;
      }

      const { error } = await (supabase as any).from("issue_reports").insert({
        company_id: companyId,
        user_id: user.id,
        message: trimmed,
        image_url: imageUrl,
      });
      if (error) throw error;
      toast({ title: "Issue reported", description: "Thanks — we've received your report." });
      setMessage("");
      setImage(null);
      onOpenChange(false);
    } catch (err: any) {
      toast({ title: "Couldn't send report", description: err.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Report an issue</DialogTitle>
          <DialogDescription>
            Tell us what went wrong or what could be better. Your report goes straight to your admin team.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Describe the issue…"
          rows={5}
          className="resize-none"
        />

        {/* Optional error screenshot */}
        {preview ? (
          <div className="relative">
            <img
              src={preview}
              alt="Attached screenshot"
              className="max-h-40 w-full rounded-lg border bg-muted/30 object-contain"
            />
            <Button
              type="button"
              size="icon"
              variant="secondary"
              className="absolute right-2 top-2 h-7 w-7 shadow-sm"
              onClick={() => setImage(null)}
              aria-label="Remove screenshot"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-4 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <ImagePlus className="h-5 w-5" />
            Attach a screenshot of the error
            <span className="text-xs font-normal">
              For better help, please upload an image (PNG/JPG, max 5 MB)
            </span>
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            setImage(e.target.files?.[0] ?? null);
            e.target.value = ""; // allow re-picking the same file
          }}
        />

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={submitting || !message.trim()}>
            {submitting ? "Sending…" : "Send report"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
