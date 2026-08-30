import './App.css';
import { Link, useNavigate} from "react-router-dom";
// import Login from './Login';
import icon1 from './assets/icon1.png';
import {auth,db} from './firebase';
import { createUserWithEmailAndPassword } from "firebase/auth";
import {doc,setDoc} from "firebase/firestore";
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { speak } from './utils/speech';
import rec from './utils/speechRecognition';
import ThemeToggle from './components/ThemeToggle';

function Register(){
    const navigate=useNavigate();
    function showPassword() {
    const x = document.getElementById("password");

    if (x.type === "password") {
      x.type = "text";
    } else {
      x.type = "password";
    }
  }

    const register = async (e) => {

    if (e && typeof e.preventDefault === 'function') e.preventDefault();

    if (password !== confirmPassword) {
      toast.error("Passwords do not match");
      speak("Passwords do not match. Please try again.");
      return;
    }

    try {

      const userCredential = await createUserWithEmailAndPassword(auth,email,password);

      await setDoc(
        doc(db, "Users", userCredential.user.uid),
        {
          name: name,
          email: email
        }
      );

      toast.success("Registration Successful");
      navigate("/login");

    } catch (error) {
      switch (error.code) {

          case "auth/weak-password":
              toast.error("Password must contain at least 6 characters.");
              speak("Password must contain at least six characters. Please try again.");
              setVoicestep("password");
              setTimeout(() => {
                rec.start();
              },7000);
              break;

          case "auth/email-already-in-use":
              toast.error("Email already exists.");
              speak("This email is already registered. Please use another email.");
              setVoicestep("email");
              setTimeout(() => {
                rec.start();
              },7000);
              break;

          case "auth/invalid-email":
              toast.error("Invalid email address.");
              speak("The email address is invalid. Please try again.");
              setVoicestep("email");
              setTimeout(() => {
                rec.start();
              },7000);
              break;

          default:
              toast.error("Registration failed.");
              speak("Registration failed. Please try again.");
              setVoicestep("userType");
              setTimeout(() => {
                rec.start();
              },7000);
      }
    

}
  };
  const[Voicestep,setVoicestep]=useState("userType");
  useEffect(() => {

    if (!rec) return;

    const welcomeMessage =
        "Welcome to IntelliLearn. Are you a new user or an existing user? Please say New User or Existing User.";

    speak(welcomeMessage);

    const timer = setTimeout(() => {
        rec.start();
    }, 7000); 

    return () => clearTimeout(timer);

}, []);

useEffect(() => {

    if (!rec) return;

    rec.onresult = (event) => {

        const transcript =event.results[0][0].transcript.toLowerCase();
        //console.log(transcript);
        if(Voicestep==="userType"){
          if (transcript.includes("existing")) {

              //speak("Navigating to login page.");

              setTimeout(() => {
                  navigate("/login");
              }, 2000);

          }
          else if (transcript.includes("new")) {

              speak("Please enter your full name.");
              setVoicestep("name");
              setTimeout(() => {
                rec.start();
              }, 2000);
              
              //toast.success("You Said: "+nameinp);
          }
          else {

              speak("I didn't understand. Please say New User or Existing User.");

              setTimeout(() => {
                  rec.start();
              }, 3000);
          }
        }
        else if(Voicestep==="name"){
          setName(transcript);
          toast.success("You Said: "+transcript);
          speak("Please tell your email address.");
          setVoicestep("email");
          setTimeout(() => {
            rec.start();
          },2000);
        }
        else if(Voicestep==="email"){
          let emailinp = transcript;
          emailinp = emailinp.replace(/at/g, "@")
            .replace(/dot/g, ".")
            .replace(/\s/g, "");
          setEmail(emailinp);
          toast.success("You Said: "+emailinp);
          speak("Please tell your Password: ");
          setVoicestep("password");
          setTimeout(() => {
            rec.start();
          },2000);
        }
        else if(Voicestep==="password"){
          let passip=transcript;
          passip = passip.replace(/\s/g, "");
          setPassword(passip);
          toast.success("Password:"+passip);
          speak("Please confirm your Password: ");
          setVoicestep("confirmPassword");
          setTimeout(() => {
            rec.start();
          },2000);
        }
        else if(Voicestep==="confirmPassword"){
          let confpass=transcript;
          confpass = confpass.replace(/\s/g, "");
          setConfirmPassword(confpass);
          toast.success("Confirm Password:"+confpass);
          speak("Please say Create Account to complete registration.");
          setVoicestep("createAccount");
          setTimeout(() => {
            rec.start();
          } ,2000);
        }
        else if(Voicestep==="createAccount"){
          if(transcript.includes("create account")){
            register();
          }
          else{
            speak("Please say Create Account to complete registration.");
            setTimeout(() => {
              rec.start();
            } ,2000);
          }
        }
    };

    rec.onerror = (event) => {

        console.log(event.error);

    };
}, [navigate, Voicestep]);


  const [name,setName]=useState("");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [confirmPassword,setConfirmPassword]=useState("");

  const startListening = () => {
    if (!rec) {
      toast.info('Speech recognition is not supported in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    rec.start();
  };
  
  return (
    <div className="container">
      <ThemeToggle className="auth-theme-toggle" />

      <div
        className="left"
        style={{
          backgroundImage: ` url(${icon1})`
        }}
      >
        <h1>IntelliLearn</h1>

        <p className="tagline">
          AI Powered Intelligent Learning Assistant for Visually Impaired Students
        </p>
      </div>

      <div className="right">

        <h2>Create Account</h2>

        <p>
          Join IntelliLearn and begin your accessible learning journey.
        </p>

        <form onSubmit={register}>

          <label>Full Name</label>
          <input type="text" placeholder="Enter your full name" value={name} onChange={(e) => setName(e.target.value)} />

          <label>Email Address</label>
          <input type="email" placeholder="Enter your email" value={email} onChange={(e) => setEmail(e.target.value)} />

          <label>Password</label>
          <input type="password" id="password"placeholder="Create password" value={password} onChange={(e) => setPassword(e.target.value)} />

          <label>Confirm Password</label>
          <input type="password" placeholder="Confirm password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />

          <div className="checkbox">
            <input
              type="checkbox"
              onChange={showPassword}
            />
            <span>Show Password</span>
          </div>
          <button type="submit" >Create Account</button>

        </form>

        <p className="login">
          Already have an account?
          <Link to="/login"> Login</Link>
        </p>

      </div>

    </div>
    
    );
}
export default Register;