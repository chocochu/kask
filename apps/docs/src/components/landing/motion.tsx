"use client";

import { MotionConfig, motion, type Variants } from "motion/react";
import type { ReactNode } from "react";

const easeOutQuint = [0.22, 1, 0.36, 1] as const;

const viewport = { once: true, amount: 0.2 } as const;

const sequence: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.075, delayChildren: 0.05 } },
};

const rise: Variants = {
  hidden: { opacity: 0, y: 14, filter: "blur(4px)" },
  visible: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.8, ease: easeOutQuint },
  },
};

const group: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.05 } },
};

const reveal: Variants = {
  hidden: { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.7, ease: easeOutQuint } },
};

interface WrapperProps {
  children: ReactNode;
  className?: string;
}

export function LandingMotion({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.5, ease: easeOutQuint }}>
      {children}
    </MotionConfig>
  );
}

export function Sequence({ children, className }: WrapperProps) {
  return (
    <motion.div className={className} initial="hidden" animate="visible" variants={sequence}>
      {children}
    </motion.div>
  );
}

export function SequenceItem({ children, className }: WrapperProps) {
  return (
    <motion.div className={className} variants={rise}>
      {children}
    </motion.div>
  );
}

export function SequenceLine({ children, className = "" }: WrapperProps) {
  return (
    <motion.span className={`block ${className}`.trim()} variants={rise}>
      {children}
    </motion.span>
  );
}

export function Reveal({ children, className }: WrapperProps) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="visible"
      viewport={viewport}
      variants={reveal}
    >
      {children}
    </motion.div>
  );
}

export function RevealList({ children, className }: WrapperProps) {
  return (
    <motion.ul
      className={className}
      initial="hidden"
      whileInView="visible"
      viewport={viewport}
      variants={group}
    >
      {children}
    </motion.ul>
  );
}

export function RevealListItem({ children, className }: WrapperProps) {
  return (
    <motion.li className={className} variants={reveal}>
      {children}
    </motion.li>
  );
}
