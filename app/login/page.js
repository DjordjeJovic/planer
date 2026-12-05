"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import "./login.css";

const RESEND_SECONDS = 60; // Supabase allows one confirmation email per address per minute

// turn Supabase's technical errors into sentences a person understands
function friendlyError(error) {
    const text = (error.message || "").toLowerCase();

    if (error.code === "over_email_send_rate_limit" || text.includes("rate limit")) {
        return "Too many emails were sent recently, so the email service is pausing for a while. Wait a few minutes (sometimes up to an hour) and try again. It is not a problem with your address.";
    }

    if (text.includes("already registered") || text.includes("already been registered")) {
        return "This email already has an account. Switch to \"Log in\" above.";
    }

    if (text.includes("invalid login credentials")) {
        return "Wrong email or password. If you have not created an account yet, choose \"Create account\" above.";
    }

    if (text.includes("email not confirmed")) {
        return "This email is not confirmed yet. Open the confirmation email we sent you and click the link in it.";
    }

    return error.message;
}

export default function LoginPage() {
    const router = useRouter();
    const [supabase] = useState(() => createClient());

    // "signup" | "login" | "sent" (the "check your email" screen)
    const [mode, setMode] = useState("signup");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [loading, setLoading] = useState(false);
    const [cooldown, setCooldown] = useState(0);

    const isSignUp = mode === "signup";

    // Already logged in, or just came back from the confirmation email -> straight to the planner.
    useEffect(() => {
        let active = true;
        let timer = null;

        function goToPlanner() {
            if (active) {
                router.replace("/planer");
            }
        }

        supabase.auth.getSession().then(({ data }) => {
            if (data.session) {
                goToPlanner();
            }
        });

        // when the link in the email is opened, Supabase signs the person in by itself
        const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
            if (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
                goToPlanner();
            }
        });

        const query = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams(window.location.hash.replace("#", ""));

        if (query.get("error_description") || hash.get("error_description")) {
            setError(
                "That confirmation link does not work any more (links expire and can be used only once). Choose \"Create account\" again to get a new email, or log in if you already confirmed."
            );
        } else if (query.get("code")) {
            setMessage("Confirming your email...");

            // the link was opened in a different browser than the one you signed up in
            timer = setTimeout(() => {
                setMessage("");
                setMode("login");
                setError(
                    "Your email is probably confirmed, but we could not sign you in automatically here. Log in with your email and password."
                );
            }, 7000);
        }

        return () => {
            active = false;
            clearTimeout(timer);
            listener.subscription.unsubscribe();
        };
    }, []);

    // countdown for the "send again" button
    useEffect(() => {
        if (cooldown <= 0) {
            return undefined;
        }

        const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);

    function switchMode(next) {
        setMode(next);
        setError("");
        setMessage("");
        setConfirmPassword("");
    }

    async function handleSubmit(event) {
        event.preventDefault();

        if (loading) {
            return;
        }

        if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
            setError("Enter a valid email address.");
            return;
        }

        if (password.length < 6) {
            setError("Password must contain at least 6 characters.");
            return;
        }

        if (isSignUp && password !== confirmPassword) {
            setError("The two passwords are not the same.");
            return;
        }

        setError("");
        setMessage("");
        setLoading(true);

        if (isSignUp) {
            const { data, error: signUpError } = await supabase.auth.signUp({
                email: email.trim(),
                password,
                // the link in the email brings the person back here and signs them in
                options: { emailRedirectTo: `${window.location.origin}/login` },
            });

            if (signUpError) {
                setError(friendlyError(signUpError));
                setLoading(false);
                return;
            }

            // for an address that already has an account Supabase pretends it worked,
            // the only hint is a user without identities
            if (data.user && data.user.identities && data.user.identities.length === 0) {
                setError("This email already has an account. Switch to \"Log in\" above.");
                setLoading(false);
                return;
            }

            if (data.session) {
                // email confirmation is switched off in Supabase: nothing to wait for
                router.replace("/planer");
                return;
            }

            setMode("sent");
            setCooldown(RESEND_SECONDS);
            setLoading(false);
            return;
        }

        const { error: signInError } = await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
        });

        if (signInError) {
            setError(friendlyError(signInError));
            setLoading(false);
            return;
        }

        router.replace("/planer");
    }

    async function handleResend() {
        if (loading || cooldown > 0) {
            return;
        }

        setError("");
        setMessage("");
        setLoading(true);

        const { error: resendError } = await supabase.auth.resend({
            type: "signup",
            email: email.trim(),
            options: { emailRedirectTo: `${window.location.origin}/login` },
        });

        setLoading(false);

        if (resendError) {
            setError(friendlyError(resendError));
            return;
        }

        setMessage("A new email is on its way.");
        setCooldown(RESEND_SECONDS);
    }

    return (
        <main className="login-page">
            <div className="login-card">
                <div className="login-brand">
                    <span className="login-brand-mark" />
                    Planner
                </div>

                {mode === "sent" ? (
                    <div className="login-sent">
                        <div className="login-sent-icon">✉</div>

                        <h1 className="login-title">Check your email</h1>

                        <p className="login-subtitle">
                            We sent a confirmation link to <strong>{email.trim()}</strong>.
                            Click it and your planner opens right away. You will not need to log
                            in.
                        </p>

                        <p className="login-hint">
                            Nothing there? Look in the spam folder. Typed the address wrong? Go
                            back and enter it again.
                        </p>

                        {error && (
                            <p className="login-error" role="alert">
                                {error}
                            </p>
                        )}

                        {message && (
                            <p className="login-success" role="status">
                                {message}
                            </p>
                        )}

                        <button
                            className="login-submit"
                            type="button"
                            disabled={loading || cooldown > 0}
                            onClick={handleResend}
                        >
                            {cooldown > 0 ? `Send again in ${cooldown}s` : "Send the email again"}
                        </button>

                        <button
                            className="login-secondary"
                            type="button"
                            onClick={() => switchMode("signup")}
                        >
                            ← Use a different email
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="login-tabs" role="tablist">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={isSignUp}
                                className={`login-tab ${isSignUp ? "is-active" : ""}`}
                                onClick={() => switchMode("signup")}
                            >
                                Create account
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={!isSignUp}
                                className={`login-tab ${!isSignUp ? "is-active" : ""}`}
                                onClick={() => switchMode("login")}
                            >
                                Log in
                            </button>
                        </div>

                        <h1 className="login-title">
                            {isSignUp ? "Create your Planner account" : "Welcome back"}
                        </h1>

                        <p className="login-subtitle">
                            {isSignUp
                                ? "New here? Start with this. The password you choose below is the password of your Planner account, and you will use it every time you log in."
                                : "Log in with the email and password you chose when you created your Planner account."}
                        </p>

                        {isSignUp && (
                            <ol className="login-steps">
                                <li>
                                    <span>1</span>Enter your email and choose a password
                                </li>
                                <li>
                                    <span>2</span>Click the link we email you
                                </li>
                                <li>
                                    <span>3</span>Your planner opens, no log in needed
                                </li>
                            </ol>
                        )}

                        <form className="login-form" onSubmit={handleSubmit} noValidate>
                            <label className="login-label" htmlFor="login-email">
                                Email
                            </label>

                            <input
                                id="login-email"
                                className="login-input"
                                type="email"
                                autoComplete="email"
                                placeholder="you@example.com"
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                            />

                            <label className="login-label" htmlFor="login-password">
                                {isSignUp ? "Choose a password" : "Password"}
                            </label>

                            <div className="login-password-wrap">
                                <input
                                    id="login-password"
                                    className="login-input"
                                    type={showPassword ? "text" : "password"}
                                    autoComplete={isSignUp ? "new-password" : "current-password"}
                                    placeholder="••••••••"
                                    value={password}
                                    onChange={(event) => setPassword(event.target.value)}
                                />

                                <button
                                    className="login-toggle"
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                >
                                    {showPassword ? "Hide" : "Show"}
                                </button>
                            </div>

                            {isSignUp && (
                                <>
                                    <label className="login-label" htmlFor="login-password-2">
                                        Repeat the password
                                    </label>

                                    <input
                                        id="login-password-2"
                                        className="login-input"
                                        type={showPassword ? "text" : "password"}
                                        autoComplete="new-password"
                                        placeholder="••••••••"
                                        value={confirmPassword}
                                        onChange={(event) => setConfirmPassword(event.target.value)}
                                    />

                                    <p className="login-hint login-hint-tight">
                                        At least 6 characters.
                                    </p>
                                </>
                            )}

                            {error && (
                                <p className="login-error" role="alert">
                                    {error}
                                </p>
                            )}

                            {message && (
                                <p className="login-success" role="status">
                                    {message}
                                </p>
                            )}

                            <button className="login-submit" type="submit" disabled={loading}>
                                {loading
                                    ? "Please wait..."
                                    : isSignUp
                                      ? "Create account"
                                      : "Log in"}
                            </button>
                        </form>

                        <p className="login-subtitle login-footer">
                            {isSignUp ? "Already have an account? " : "First time here? "}

                            <button
                                type="button"
                                className="login-switch"
                                onClick={() => switchMode(isSignUp ? "login" : "signup")}
                            >
                                {isSignUp ? "Log in" : "Create an account"}
                            </button>
                        </p>
                    </>
                )}
            </div>
        </main>
    );
}