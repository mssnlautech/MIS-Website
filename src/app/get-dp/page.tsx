import type { Metadata } from "next";
import Container from "@/components/Container";
import SectionHeading from "@/components/SectionHeading";
import DpMaker from "@/components/DpMaker";
import { DP_VENUE, EVENT } from "@/lib/data";

const description = `Make your ${EVENT.cohort} display picture: add a photo, your name and your role, and let people know you'll be at ${DP_VENUE} on ${EVENT.dateLabel}.`;
const shareTitle = `Get your ${EVENT.cohort} DP · ${EVENT.name}`;

// openGraph/twitter replace the layout's wholesale (shallow merge), so the
// image and site name are restated here.
export const metadata: Metadata = {
  title: "Get your DP",
  description,
  openGraph: {
    title: shareTitle,
    description,
    url: "/get-dp",
    siteName: `${EVENT.name} — ${EVENT.cohort}`,
    images: ["/MIS_LOGO.jpg"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: shareTitle,
    description,
    images: ["/MIS_LOGO.jpg"],
  },
};

export default function GetDpPage() {
  return (
    <div className="py-14 sm:py-24">
      <Container className="flex flex-col items-center gap-10 sm:gap-14">
        <SectionHeading
          eyebrow="Get your DP"
          title="Let everyone know you'll be in the room."
          description={`Attending, volunteering, pitching or selling as a vendor? Add a photo, your name and your role, then download a ${EVENT.cohort} display picture for your WhatsApp, Instagram, X or LinkedIn. It takes under a minute.`}
        />
        <DpMaker />
      </Container>
    </div>
  );
}
