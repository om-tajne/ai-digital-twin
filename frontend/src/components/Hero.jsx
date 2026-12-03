import heroImage from "../assets/hero.png";
import { useNavigate } from "react-router-dom";
import "./Hero.css";

const Hero = () => {
  const navigate = useNavigate();

  return (
    <section className="hero-section">
      <img
        src={heroImage}
        alt="AI Digital Twin smart learning platform"
        className="hero-banner"
        onClick={() => navigate("/upload-pdf")}
      />
    </section>
  );
};

export default Hero;
