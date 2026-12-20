/** The credit every image that shows the Bits2Bites scan carries, in the image itself. */
export const SCAN_CREDIT = 'Scan: Bits2Bites dataset (CC BY-NC-SA 4.0)'

/** The credit as a line in the small grey style of the banner's credit. */
export function creditLine(): string {
  return `<p class="credit">${SCAN_CREDIT}</p>`
}
