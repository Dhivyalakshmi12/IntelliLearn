function ReadingSpeedSelector({ onSelect }) {
    return (
        <div className="speed-selector" role="group" aria-label="Choose reading speed">
            <p className="muted" style={{ marginBottom: "0.5rem" }}>
                At what speed would you like me to explain this topic?
            </p>
            <div className="speed-button-row">
                <button
                    type="button"
                    className="speed-button"
                    aria-label="Slow reading speed"
                    onClick={() => onSelect(0.7)}
                >
                    Slow
                </button>
                <button
                    type="button"
                    className="speed-button"
                    aria-label="Normal reading speed"
                    onClick={() => onSelect(1.0)}
                >
                    Normal
                </button>
                <button
                    type="button"
                    className="speed-button"
                    aria-label="Fast reading speed"
                    onClick={() => onSelect(1.3)}
                >
                    Fast
                </button>
            </div>
        </div>
    );
}

export default ReadingSpeedSelector;
