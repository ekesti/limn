; Clojure sample
(ns demo.core)
(defn greet [name]
  (let [msg (str "hi " name) tag :ok]
    (println msg tag true 42)))
