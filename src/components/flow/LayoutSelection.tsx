import { Button } from '@/components/ui/button';
import { motion } from 'motion/react';

export function LayoutSelection({ onSelect }: { onSelect: (layout: number) => void }) {
  return (
    <motion.div className="max-w-md mx-auto space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h2 className="text-3xl font-black uppercase text-center">Select Layout</h2>
      {[2, 3, 4].map((l) => (
        <Button key={l} onClick={() => onSelect(l)} className="w-full h-20 rounded-3xl text-xl">
          {l} Photos
        </Button>
      ))}
    </motion.div>
  );
}
