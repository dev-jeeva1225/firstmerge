// Loaded after first paint: LazyMotion renders m.* components without their animation
// code until this chunk arrives (about 20 kB gzip kept out of the main bundle).
export { domAnimation as default } from 'motion/react'
