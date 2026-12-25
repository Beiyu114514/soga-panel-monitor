/**
 * Built-in card scheme / 3D Secure (ACS) domains.
 *
 * These are not necessarily malicious; they are tracked under the informational
 * `card3ds` category so carding / card-verification evidence can be spotted.
 * Prefer specific verification / ACS hosts over broad bank or issuer domains.
 */
export const CARD_3DS_DOMAINS: string[] = [
  // Card schemes' 3DS / verification properties
  "verifiedbyvisa.com",
  "visa.com",
  "visaeurope.com",
  "securecode.com",
  "mastercard.com",
  "mastercardservices.com",
  "discover.com",
  "discovercard.com",
  "americanexpress.com",
  "jcb.com",
  "jcb.co.jp",
  // 3DS / ACS service providers
  "cardinalcommerce.com",
  "arcot.com",
  "arcotsystems.com",
  "modirum.com",
  "netcetera.com",
  "netcetera-payment.ch",
  "wlp-acs.com",
  "gpwebpay.com",
  "gpwebpay.cz",
];
