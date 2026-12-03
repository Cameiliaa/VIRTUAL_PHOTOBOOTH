import { Button } from '@/components/ui/button';
import { motion } from 'motion/react';

export const FILTERS = ['Normal', 'Warm', 'Bright', 'B&W', 'Soft'];

export function FilterSelection({ onSelect }: { onSelect: (filter: string) => void }) {
  return (
    <motion.div className="max-w-md mx-auto space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <h2 className="text-3xl font-black uppercase text-center">Select Filter</h2>
      <div className="grid grid-cols-2 gap-4">
        {FILTERS.map((f) => (
          <Button key={f} onClick={() => onSelect(f)} className="h-20 rounded-3xl">
            {f}
          </Button>
        ))}
      </div>
    </motion.div>
  );
}
