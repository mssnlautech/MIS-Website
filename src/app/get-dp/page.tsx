import type { Metadata } from "next";
import Container from "@/components/Container";
import SectionHeading from "@/components/SectionHeading";
import DpMaker from "@/components/DpMaker";
import { EVENT } from "@/lib/data";

const city = EVENT.city.split(",")[0];

export const metadata: Metadata = {
  title: "Get your DP",
  description: `Make your ${EVENT.cohort} display picture: add a photo and your name, download it, and let people know you'll be in the room in ${city} on ${EVENT.dateLabel}.`,
};

export default function GetDpPage() {
  return (
    <div className="py-14 sm:py-24">
      <Container className="flex flex-col items-center gap-10 sm:gap-14">
        <SectionHeading
          eyebrow="Get your DP"
          title="Let everyone know you'll be in the room."
          description={`Add a photo and your name, and download a ${EVENT.cohort} display picture for your WhatsApp, Instagram, X or LinkedIn. It takes under a minute.`}
        />
        <DpMaker />
      </Container>
    </div>
  );
}
