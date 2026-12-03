import { Button } from '@/components/ui/button';
import { motion } from 'motion/react';

export function PostCapturePreview({ photos, onRetake, onContinue }: { photos: string[], onRetake: () => void, onContinue: () => void }) {
  return (
    <motion.div className="max-w-md mx-auto space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h2 className="text-3xl font-black uppercase text-center">Preview</h2>
      <div className="grid grid-cols-2 gap-4">
        {photos.map((p, i) => <img key={i} src={p} className="rounded-xl w-full" />)}
      </div>
      <Button onClick={onContinue} className="w-full h-14 rounded-full">Continue to Editor</Button>
      <Button onClick={onRetake} variant="ghost" className="w-full">Retake</Button>
    </motion.div>
  );
}
