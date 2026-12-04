(ns demo.core
  (:require [clojure.string :as str]))

(def ^:private ^String pattern #"\d+\s+\"ok\"")
(def chars [\" \newline \u00DF \o303])

#_(commented-out form)
(defn parse-pair [x]
  (let [k ::local/item
        op :+]
    #?(:clj #{k op}
       :cljs (list k x))))
