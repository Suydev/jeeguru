import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/**
 * Apple's iOS switch (Suyash's order, 2026-12-09): a 51×31 track in
 * Apple's green (#34C759) when on and a neutral grey when off, a white
 * knob with a soft shadow that stretches a touch while pressed and
 * settles on the app's ease-out-expo token. The visual stays iOS-sized;
 * the ::after hit area reaches at least 44px tall so thumbs never miss.
 * Reduced motion makes the change instant, per the app-wide rule.
 */
function Switch({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-transparent p-[1px] transition-[background-color] duration-300 ease-out-expo outline-none group-has-[:focus-visible]/field-label:border-transparent group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-[31px] data-[size=default]:w-[51px] data-[size=sm]:h-[26px] data-[size=sm]:w-[42px] dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:bg-[#34C759] data-unchecked:bg-[#E9E9EA] dark:data-unchecked:bg-[#39393D] data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-full bg-white shadow-[0_3px_8px_rgba(0,0,0,0.15),0_0_2px_rgba(0,0,0,0.12)] ring-0 transition-[transform,width] duration-300 ease-out-expo motion-reduce:transition-none group-data-[size=default]/switch:h-[27px] group-data-[size=default]/switch:w-[27px] group-data-[size=sm]/switch:h-[22px] group-data-[size=sm]/switch:w-[22px] group-data-[size=default]/switch:group-active/switch:w-[34px] group-data-[size=sm]/switch:group-active/switch:w-[28px] group-data-[size=default]/switch:data-checked:translate-x-[20px] group-data-[size=sm]/switch:data-checked:translate-x-[16px] group-data-[size=default]/switch:data-checked:group-active/switch:translate-x-[13px] group-data-[size=sm]/switch:data-checked:group-active/switch:translate-x-[10px] group-data-[size=default]/switch:data-unchecked:translate-x-0 group-data-[size=sm]/switch:data-unchecked:translate-x-0"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
