import {useEffect} from "react";
import {useLocation} from "react-router";
import HeroSection from "../components/HeroSection";
import AboutSection from "../components/AboutSection";
import StructureSection from "../components/StructureSection";
import TeamSection from "../components/TeamSection";
import ServicesSection from "../components/ServicesSection";

export default function HomePage() {
  // the router does not scroll to #anchors itself (e.g. "Book" in the header)
  const {hash, key} = useLocation();
  useEffect(() => {
    if (hash)
      document
        .getElementById(hash.slice(1))
        ?.scrollIntoView({behavior: "smooth", block: "center"});
  }, [hash, key]);

  return (
    <>
      <HeroSection />
      <AboutSection />
      <StructureSection />
      <TeamSection />
      <ServicesSection />
    </>
  );
}
