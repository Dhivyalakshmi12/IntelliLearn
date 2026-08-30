import icon2 from './assets/icon2.png';
import {signInWithEmailAndPassword} from "firebase/auth";
import {Link, useNavigate} from "react-router-dom";
import { useEffect, useState } from 'react';
import {auth} from './firebase';
import { toast } from 'react-toastify';
import rec from './utils/speechRecognition';
import {speak} from './utils/speech';
import ThemeToggle from './components/ThemeToggle';

function Login(){
    const [email,setEmail]=useState("");
    const [password,setPassword]=useState("");
    const [voiceStep,setVoiceStep]=useState("email");
    const navigate=useNavigate();

    const startListening = () => {
        if (rec) {
            rec.start();
        }
    };

    const login=async(e)=>{

    if (e && typeof e.preventDefault === "function") {
        e.preventDefault();
    }


    try{

    await signInWithEmailAndPassword(auth,email,password);
    toast.success("Login Success");
    navigate("/home");
    }
    catch(error){

    toast.error(error.message);
    speak("Login failed.Please check your email and password and try again.");
    speak("Please say your email again to login.");
    setVoiceStep("email");
    setTimeout(() => {
        startListening();
    },7000);
    }
    }
    useEffect(() => {
        if(!rec)
            return;
        speak("Welcome back to IntelliLearn. Please say your email to login.");
        const timer= setTimeout(() => {
            startListening();
        },7000);
        return () => clearTimeout(timer);
    },[]);
    useEffect(() => {

    if (!rec) return;

    rec.onresult = (event) => {

        const transcript =event.results[0][0].transcript.toLowerCase();
        if (voiceStep === "email") {

            let email = transcript
                .replace(/at/g, "@")
                .replace(/dot/g, ".")
                .replace(/\s/g, "");
            setEmail(email);
            toast.success("You said:"+transcript);
            speak("Please tell your password.");
            setVoiceStep("password");
            setTimeout(() => {
                startListening();
            }, 2000);
        }
        else if (voiceStep === "password") {
            let pass = transcript.replace(/\s/g, "");
            setPassword(pass);
            speak("Please say Login.");
            setVoiceStep("login");
            setTimeout(() => {
                startListening();
            }, 2000);
        }
        else if (voiceStep === "login") {
            if (transcript.includes("login")) {
                login();
            } else {
                speak("Please say Login.");
                setTimeout(() => {
                    startListening();
                }, 2000);
            }
        }
    };
    }, [voiceStep,navigate]);
    return (
        <div className="container1">
            <ThemeToggle className="auth-theme-toggle" />
            <div className="left-1">
                <h2>Welcome Back</h2>
            
                <p>Join IntelliLearn and begin your accessible learning journey.</p>
                <form onSubmit={login}>
                    <label>Email Address</label>
                    <input type="email" placeholder="Enter your email" value={email} onChange={(e) => setEmail(e.target.value)} />
                    <label>Password</label>
                    <input type="password" placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    <button type="submit">Login</button>
                </form>
                <p className="login">Don't have an account?<Link to="/"> Register Here</Link></p>
            </div>
            <div className="right-1" style={{
                      backgroundImage: ` url(${icon2})`
                    }}>
                {/* <h1>IntelliLearn</h1>
                <p className="tagline">
                    AI Powered Intelligent Learning Assistant for Visually Impaired Students
                </p> */}
            </div>
        </div>
    );
}
export default Login;